/**
 * Lifecycle wrapper around {@link HarnessClient}: spawns the
 * `dsh-jsonrpc-agent` runtime, performs the `initialize` handshake, and
 * registers the `onRequest` handler that routes `approval/ask` and
 * `userQuestion/ask` to the {@link ApprovalBridge}. Session notifications are
 * surfaced via a callback so the chat view can stream them.
 * @module dsh-vscode/harnessManager
 */

import { randomUUID } from 'node:crypto'
import { HarnessClient } from '@deepseek-ai/dsh-sdk-client'
import type { HarnessNotification } from '@deepseek-ai/dsh-sdk-client'
import { buildContextPrefix } from './contextProvider'
import { ApprovalBridge } from './approvalBridge'
import type { ChatMessage } from './types'

/** Options for {@link HarnessManager.start}. */
export interface HarnessStartOptions {
  /** Executable path (dsh-jsonrpc-agent or node). */
  command: string
  /** Arguments for the executable. */
  args: string[]
  /** Complete child environment. */
  env: NodeJS.ProcessEnv
  /** Workspace cwd recorded on every SDK-created session. */
  cwd: string
  /** Provider route. */
  provider: string
  /** Model name. */
  model: string
}

/** Callback when a new chat message should be rendered. */
export type OnChatMessage = (message: ChatMessage) => void

/** Callback when an existing message should be updated (streaming append). */
export type OnChatMessageUpdate = (id: string, text: string) => void

/** Callback when an approval is resolved (dismiss the pending card). */
export type OnApprovalResolved = (id: string) => void

/** Callback when the session status changes. */
export type OnSessionStatus = (status: 'idle' | 'running') => void

/** Callback for extension diagnostics. */
export type OnLog = (line: string) => void

/** Accumulator for the current assistant message during streaming. */
interface PendingAssistant {
  textId: string
  text: string
  reasoningId: string
  reasoning: string
}

/**
 * Manages one SDK client and its active session. The client owns the runtime
 * subprocess; calling {@link close} tears it down through the protocol
 * shutdown + dispose ladder.
 */
export class HarnessManager {
  private client: HarnessClient | undefined
  private activeSessionId: string | undefined
  private approvalBridge: ApprovalBridge | undefined
  private readonly onChatMessage: OnChatMessage
  private readonly onChatMessageUpdate: OnChatMessageUpdate
  private readonly onApprovalResolved: OnApprovalResolved
  private readonly onSessionStatus: OnSessionStatus
  private readonly onLog: OnLog

  /**
   * @param onChatMessage - new message callback.
   * @param onChatMessageUpdate - streaming update callback.
   * @param onApprovalResolved - approval dismissed callback.
   * @param onSessionStatus - status change callback.
   */
  constructor(
    onChatMessage: OnChatMessage,
    onChatMessageUpdate: OnChatMessageUpdate,
    onApprovalResolved: OnApprovalResolved,
    onSessionStatus: OnSessionStatus,
    onLog: OnLog = () => {},
  ) {
    this.onChatMessage = onChatMessage
    this.onChatMessageUpdate = onChatMessageUpdate
    this.onApprovalResolved = onApprovalResolved
    this.onSessionStatus = onSessionStatus
    this.onLog = onLog
  }

  /** Whether a client and session are active. */
  get isActive(): boolean {
    return this.client !== undefined && this.activeSessionId !== undefined
  }

  /** The active session id, or undefined. */
  get sessionId(): string | undefined {
    return this.activeSessionId
  }

  /**
   * Spawn the runtime and perform the handshake. Registers the
   * `approval/ask` and `userQuestion/ask` handlers so the server can forward
   * interactive decisions to the VSCode UI.
   * @param options - launch spec and handshake route.
   */
  async start(options: HarnessStartOptions): Promise<void> {
    if (this.client !== undefined) await this.close()
    this.approvalBridge = new ApprovalBridge(this.onChatMessage, this.onApprovalResolved)
    const client = new HarnessClient({
      command: options.command,
      args: options.args,
      env: options.env,
      requestTimeoutMs: 30_000,
    })
    client.start()
    this.log('HarnessClient started, initializing with cwd:', options.cwd)
    await client.initialize({
      cwd: options.cwd,
      provider: options.provider,
      model: options.model,
    })
    this.log('HarnessClient initialize succeeded')
    // Route server→client requests to the approval bridge. A thrown error
    // becomes a -32603 error frame on the wire; the server normalizes it to
    // the fail-closed outcome for approvals.
    const bridge = this.approvalBridge
    client.onRequest(async (method, params) => {
      if (method === 'approval/ask') {
        return bridge.handleApproval(params as {
          sessionId?: string
          toolName: string
          callId?: string
          reason?: string
        })
      }
      if (method === 'userQuestion/ask') {
        return bridge.handleUserQuestion(params as {
          sessionId?: string
          questions: Array<{
            id: string
            question: string
            detail?: string
            options?: Array<{ label: string; description?: string }>
            multiSelect?: boolean
          }>
        })
      }
      throw new Error(`unknown request method: ${method}`)
    })
    this.client = client
  }

  /**
   * Create a new session with a fresh id. Resets the active session.
   * @returns the new session id.
   */
  newSession(): string {
    const sessionId = randomUUID()
    this.activeSessionId = sessionId
    return sessionId
  }

  /**
   * Set the active session id (e.g. when restoring a persisted session).
   * @param sessionId - the session id to activate.
   */
  setSessionId(sessionId: string): void {
    this.activeSessionId = sessionId
  }

  /**
   * Send one user message, prepending the workspace context prefix. Subscribes
   * to session notifications and streams assistant content to the chat view.
   * @param text - the user's input text.
   * @returns the queued message id from the server.
   */
  async sendMessage(text: string): Promise<string> {
    if (this.client === undefined) throw new Error('harness client is not started')
    if (this.activeSessionId === undefined) throw new Error('no active session; call newSession() first')
    const sessionId = this.activeSessionId
    const prefix = buildContextPrefix()
    const contentBlocks = [{ type: 'text', text: prefix + text }]
    this.log('sending prompt to session', sessionId, 'text:', text)
    const messageId = await this.client.prompt(sessionId, contentBlocks as Parameters<HarnessClient['prompt']>[1])
    this.log('prompt accepted, messageId:', messageId)
    const subscription = this.client.subscribeSessionTree(sessionId)
    void this.drainNotifications(subscription)
    return messageId
  }

  /**
   * Drain session notifications, streaming assistant text and status updates.
   * Stops when the subscription closes (runtime exit or close).
   * @param subscription - the notification stream from the client.
   */
  private async drainNotifications(subscription: AsyncIterable<HarnessNotification>): Promise<void> {
    const pendingAssistant: PendingAssistant = { textId: '', text: '', reasoningId: '', reasoning: '' }
    try {
      for await (const notification of subscription) {
        this.routeNotification(notification, pendingAssistant)
      }
    } catch {
      // Subscription closed; the chat view already shows the last state.
    }
  }

  /**
   * Route one notification to the appropriate chat-view callback.
   * @param notification - the wire notification.
   * @param pendingAssistant - accumulator for the current assistant message.
   */
  private routeNotification(
    notification: HarnessNotification,
    pendingAssistant: PendingAssistant & { currentBlock?: string },
  ): void {
    this.log('notification:', notification.method, JSON.stringify(notification.params).slice(0, 200))
    if (notification.method === 'session.status') {
      const status = (notification.params as { status?: 'idle' | 'running' }).status
      if (status !== undefined) this.onSessionStatus(status)
      return
    }
    if (notification.method !== 'session.event') return
    const event = (notification.params as { event?: { type?: string; data?: unknown } }).event
    if (event === undefined || typeof event !== 'object') return
    const type = (event as { type?: string }).type
    if (type === undefined) return
    this.routeSessionEvent(type, event as Record<string, unknown>, pendingAssistant)
  }

  /**
   * Route one session-log event to chat-view updates. Accumulates assistant
   * text deltas into one message per turn, flushing on turn end.
   */
  private routeSessionEvent(
    type: string,
    event: Record<string, unknown>,
    pendingAssistant: PendingAssistant,
  ): void {
    if (type === 'turn/start') {
      pendingAssistant.textId = `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      pendingAssistant.text = ''
      pendingAssistant.reasoningId = `reasoning-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      pendingAssistant.reasoning = ''
      // Reserve a placeholder for reasoning; hidden by default in the webview.
      this.onChatMessage({ id: pendingAssistant.reasoningId, role: 'reasoning', text: '' })
      return
    }
    if (type === 'turn/end') {
      const reason = (event as Record<string, unknown>).reason
      if (typeof reason === 'object' && reason !== null && (reason as Record<string, unknown>).kind === 'error') {
        const errorMessage = (reason as Record<string, unknown>).error && typeof (reason as Record<string, unknown>).error === 'object'
          ? ((reason as Record<string, Record<string, unknown>>).error.message as string) ?? 'unknown runtime error'
          : String(reason)
        this.onChatMessage({ id: `err-${Date.now()}`, role: 'error', text: `Error: ${errorMessage}` })
      }
      pendingAssistant.textId = ''
      pendingAssistant.text = ''
      pendingAssistant.reasoningId = ''
      pendingAssistant.reasoning = ''
      this.onSessionStatus('idle')
      return
    }
    // Assistant finish errors (e.g. missing API key) surface immediately.
    if (type === 'assistant/chunk') {
      const data = (event as Record<string, unknown>).data
      const chunk = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).chunk : undefined
      const finishReason = typeof chunk === 'object' && chunk !== null ? (chunk as Record<string, unknown>).reason : undefined
      if (typeof finishReason === 'object' && finishReason !== null && (finishReason as Record<string, unknown>).kind === 'error') {
        const failure = (finishReason as Record<string, unknown>).failure
        const message = typeof failure === 'object' && failure !== null && typeof (failure as Record<string, unknown>).message === 'string'
          ? (failure as Record<string, unknown>).message
          : `assistant finish error: ${JSON.stringify(finishReason)}`
        this.onChatMessage({ id: `err-${Date.now()}`, role: 'error', text: `Error: ${String(message)}` })
        this.onSessionStatus('idle')
        return
      }
    }

    // Assistant text/reasoning deltas: stream into separate message blocks.
    if (type === 'assistant/chunk') {
      const data = (event as Record<string, unknown>).data
      const chunk = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).chunk : undefined
      if (typeof chunk === 'object' && chunk !== null) {
        const chunkType = (chunk as Record<string, unknown>).type
        const chunkDelta = (chunk as Record<string, unknown>).text
        if (typeof chunkDelta === 'string' && chunkDelta !== '') {
          if (chunkType === 'reasoning-delta') {
            pendingAssistant.reasoning += chunkDelta
            this.onChatMessageUpdate(pendingAssistant.reasoningId, pendingAssistant.reasoning)
          } else {
            pendingAssistant.text += chunkDelta
            this.onChatMessageUpdate(pendingAssistant.textId, pendingAssistant.text)
          }
        }
      }
      return
    }

    const data = event.data
    const delta = typeof data === 'string' ? data : (data as { text?: string } | undefined)?.text
    if (typeof delta === 'string' && delta !== '') {
      pendingAssistant.text += delta
      this.onChatMessageUpdate(pendingAssistant.textId, pendingAssistant.text)
    }
  }

  private log(...values: unknown[]): void {
    this.onLog(`[dsh-vscode] ${values.map(v => typeof v === 'string' ? v : JSON.stringify(v)).join(' ')}`)
  }

  /** The approval bridge (for command-driven resolution), when started. */
  get approval(): ApprovalBridge | undefined {
    return this.approvalBridge
  }

  /**
   * Shut the runtime down and clear state. Safe to call when not started.
   */
  async close(): Promise<void> {
    const client = this.client
    this.client = undefined
    this.activeSessionId = undefined
    this.approvalBridge = undefined
    if (client !== undefined) await client.close()
  }
}
