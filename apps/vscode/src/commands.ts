/**
 * Register the extension commands. Each command returns a disposable so the
 * extension can dispose them on deactivation.
 * @module dsh-vscode/commands
 */

import * as vscode from 'vscode'
import type { HarnessManager } from './harnessManager'
import type { ChatViewProvider } from './chatViewProvider'
import type { ChatMessage, SessionSummary, WebviewToExtensionMessage } from './types'
import { buildContextPrefix } from './contextProvider'
import { deleteSession, listSessions, pickSession, resolveSessionRoot } from './sessionStore'
import { buildPluginStatuses } from './pluginInventory'
import { chooseInitialSessionId } from './sessionSelection'
import type { UsageMetrics } from './usageMetrics'
import { settingsForReasoningMode } from './reasoningSettings'

const LAST_SESSION_KEY = 'dsh.lastSessionId'

/** Host-owned state for one independently rendered conversation. */
export interface ConversationState {
  /** Messages currently known to the extension host. */
  messages: ChatMessage[]
  /** Last activity timestamp used to order the switcher. */
  updatedAt: number
  /** Whether persisted history has already been loaded into messages. */
  hydrated: boolean
  /** Whether the persistence backend currently has a transcript. */
  persisted: boolean
  /** Session-wide token accounting for this conversation. */
  metrics: UsageMetrics
}

/** Factory returning a registration function bound to the given manager and view. */
export interface CommandContext {
  /** The harness manager driving the SDK client. */
  manager: HarnessManager
  /** The chat view provider receiving rendered messages. */
  view: ChatViewProvider
  /** Independent message state keyed by session id. */
  conversations: Map<string, ConversationState>
  /** Mutable runtime activity state shared with manager callbacks. */
  runtimeState: { running: boolean }
  /** The extension root URI, used to resolve the bundled runtime path. */
  extensionUri: vscode.Uri
  /** Global storage URI for writable runtime artifacts (e.g. generated cordis.yml). */
  globalStorageUri: vscode.Uri
  /** Encrypted extension secret storage. */
  secrets: vscode.SecretStorage
  /** Workspace-scoped durable state used to reopen the last conversation. */
  workspaceState: vscode.Memento
  /** Returns the path to a generated cordis.yml that reflects current settings. */
  getRuntimeConfigPath: () => Promise<string>
  /** Returns configured Loader candidates, or undefined when an external runtime does not expose its composition. */
  getConfiguredPluginIds: () => Promise<string[] | undefined>
  /** Diagnostic logger. */
  log: (...values: unknown[]) => void
}

const getConversation = (ctx: CommandContext, sessionId: string): ConversationState => {
  let conversation = ctx.conversations.get(sessionId)
  if (conversation === undefined) {
    conversation = {
      messages: [],
      updatedAt: Date.now(),
      hydrated: false,
      persisted: false,
      metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 },
    }
    ctx.conversations.set(sessionId, conversation)
  }
  return conversation
}

const conversationTitle = (sessionId: string, conversation: ConversationState): string => {
  const firstUserText = conversation.messages.find(message => message.role === 'user')?.text.trim()
  if (firstUserText !== undefined && firstUserText !== '') {
    return firstUserText.length > 42 ? `${firstUserText.slice(0, 39)}...` : firstUserText
  }
  return `Session ${sessionId.slice(0, 8)}`
}

const appendConversationMessage = (ctx: CommandContext, message: ChatMessage): void => {
  const sessionId = ctx.manager.sessionId
  if (sessionId !== undefined) {
    const conversation = getConversation(ctx, sessionId)
    if (!conversation.messages.some(existing => existing.id === message.id)) conversation.messages.push(message)
    conversation.updatedAt = Date.now()
  }
  ctx.view.postMessage({ type: 'appendMessage', message })
}

async function publishSessions(ctx: CommandContext): Promise<void> {
  for (const entry of await listSessions()) {
    const conversation = ctx.conversations.get(entry.id)
    if (conversation === undefined) {
      ctx.conversations.set(entry.id, {
        messages: [],
        updatedAt: entry.mtime,
        hydrated: false,
        persisted: true,
        metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 },
      })
    } else {
      conversation.persisted = true
      conversation.updatedAt = Math.max(conversation.updatedAt, entry.mtime)
    }
  }
  const sessions: SessionSummary[] = [...ctx.conversations.entries()]
    .map(([id, conversation]) => ({ id, title: conversationTitle(id, conversation), updatedAt: conversation.updatedAt }))
    .sort((left, right) => right.updatedAt - left.updatedAt)
  ctx.view.postMessage({ type: 'setSessions', sessions, activeSessionId: ctx.manager.sessionId })
}

const rememberSession = async (ctx: CommandContext, sessionId: string | undefined): Promise<void> => {
  await ctx.workspaceState.update(LAST_SESSION_KEY, sessionId)
}

/** Options passed to the webview message router. */
export interface RouterOptions {
  /** Returns the path to a generated cordis.yml that reflects current settings. */
  getRuntimeConfigPath: () => Promise<string>
  /** Callback when model/thinking settings change from the webview. */
  onSettingsChanged: () => void
}

/**
 * Register all MVP commands and the webview-message router.
 * @param ctx - the command context.
 * @returns disposables for the registered commands and webview handler.
 */
export function registerCommands(ctx: CommandContext): vscode.Disposable[] {
  const disposables: vscode.Disposable[] = []
  const manager = ctx.manager

  disposables.push(vscode.commands.registerCommand('dsh.newSession', async () => {
    if (ctx.runtimeState.running) {
      void vscode.window.showWarningMessage('Stop the current turn before creating another conversation.')
      return
    }
    try {
      await ensureStarted(ctx)
    } catch (error) {
      appendConversationMessage(ctx, {
        id: `err-${Date.now()}`,
        role: 'system',
        text: `Failed to start harness runtime: ${String(error)}`,
      })
      return
    }
    const sessionId = manager.newSession()
    await rememberSession(ctx, sessionId)
    ctx.conversations.set(sessionId, {
      messages: [],
      updatedAt: Date.now(),
      hydrated: true,
      persisted: false,
      metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 },
    })
    ctx.view.postMessage({ type: 'renderMessages', messages: [] })
    ctx.view.postMessage({ type: 'showUsageMetrics', metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 } })
    ctx.view.postMessage({ type: 'sessionReady', sessionId })
    appendConversationMessage(ctx, { id: `sys-${Date.now()}`, role: 'system', text: `New session: ${sessionId}` })
    await publishSessions(ctx)
    ctx.view.show()
  }))

  disposables.push(vscode.commands.registerCommand('dsh.sendMessage', async (text?: string) => {
    const sessionId = manager.sessionId
    if (!manager.isActive || sessionId === undefined) {
      void vscode.window.showWarningMessage('Start a session first: DSH: New Session')
      return
    }
    const body = text ?? await vscode.window.showInputBox({ prompt: 'Message' })
    if (body === undefined || body === '') return
    const conversation = getConversation(ctx, sessionId)
    conversation.updatedAt = Date.now()
    appendConversationMessage(ctx, { id: `user-${Date.now()}`, role: 'user', text: body })
    await publishSessions(ctx)
    ctx.runtimeState.running = true
    void vscode.commands.executeCommand('setContext', 'dsh.running', true)
    try {
      const model = vscode.workspace.getConfiguration('dsh').get<string>('model') ?? 'deepseek-v4-flash'
      await manager.sendMessage(body, model)
    } catch (error) {
      const details = error instanceof Error && error.stack !== undefined ? `${error.message}\n${error.stack}` : String(error)
      appendConversationMessage(ctx, { id: `err-${Date.now()}`, role: 'system', text: `Error: ${details}` })
      ctx.runtimeState.running = false
      void vscode.commands.executeCommand('setContext', 'dsh.running', false)
    }
  }))

  disposables.push(vscode.commands.registerCommand('dsh.listSessions', async () => {
    await restorePickedSession(ctx)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.restoreSession', async () => {
    await restorePickedSession(ctx)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.switchSession', async (sessionId: string) => {
    await switchSession(ctx, sessionId)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.deleteSession', async (sessionId?: string) => {
    const id = sessionId ?? manager.sessionId
    if (id === undefined) return
    if (ctx.runtimeState.running) {
      void vscode.window.showWarningMessage('Stop the current turn before switching or deleting conversations.')
      return
    }
    const choice = await vscode.window.showWarningMessage(
      `Delete conversation ${conversationTitle(id, getConversation(ctx, id))}?`,
      { modal: true },
      'Delete',
    )
    if (choice !== 'Delete') return
    await manager.close()
    ctx.runtimeState.running = false
    void vscode.commands.executeCommand('setContext', 'dsh.running', false)
    try {
      await deleteSession(id)
    } catch (error) {
      void vscode.window.showErrorMessage(`Failed to delete conversation: ${error instanceof Error ? error.message : String(error)}`)
      await switchSession(ctx, id)
      return
    }
    ctx.conversations.delete(id)
    await publishSessions(ctx)
    const next = [...ctx.conversations.entries()].sort((left, right) => right[1].updatedAt - left[1].updatedAt)[0]?.[0]
    if (next === undefined) await vscode.commands.executeCommand('dsh.newSession')
    else await switchSession(ctx, next)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.refreshSessions', async () => {
    await publishSessions(ctx)
    const orderedIds = [...ctx.conversations.entries()]
      .sort((left, right) => right[1].updatedAt - left[1].updatedAt)
      .map(([id]) => id)
    const sessionId = chooseInitialSessionId(
      manager.sessionId,
      ctx.workspaceState.get<string>(LAST_SESSION_KEY),
      orderedIds,
    )
    if (sessionId === undefined) {
      ctx.view.postMessage({ type: 'renderMessages', messages: [] })
      await rememberSession(ctx, undefined)
      return
    }
    if (manager.sessionId === sessionId) {
      const conversation = getConversation(ctx, sessionId)
      ctx.view.postMessage({ type: 'renderMessages', messages: conversation.messages })
      ctx.view.postMessage({ type: 'showUsageMetrics', metrics: conversation.metrics })
      ctx.view.postMessage(ctx.runtimeState.running
        ? { type: 'sessionRunning' }
        : { type: 'sessionReady', sessionId })
      await rememberSession(ctx, sessionId)
      return
    }
    await switchSession(ctx, sessionId)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.approveTool', async (id?: string) => {
    const approvalId = id ?? await vscode.window.showInputBox({ prompt: 'Approval id' })
    if (approvalId === undefined) return
    manager.approval?.resolve(approvalId, 'allowed-once')
  }))

  disposables.push(vscode.commands.registerCommand('dsh.denyTool', async (id?: string) => {
    const approvalId = id ?? await vscode.window.showInputBox({ prompt: 'Approval id' })
    if (approvalId === undefined) return
    manager.approval?.resolve(approvalId, 'rejected')
  }))

  disposables.push(vscode.commands.registerCommand(
    'dsh.answerQuestion',
    (id: string, selected: string[], custom?: string) => {
      manager.answerUserQuestion(id, selected, custom)
    },
  ))

  disposables.push(vscode.commands.registerCommand('dsh.stop', async () => {
    try {
      await manager.cancel()
    } catch (error) {
      appendConversationMessage(ctx, { id: `err-${Date.now()}`, role: 'system', text: `Failed to stop session: ${error instanceof Error ? error.message : String(error)}` })
    }
  }))

  disposables.push(vscode.commands.registerCommand('dsh.listEnabledPlugins', async () => {
    if (!manager.isActive) {
      void vscode.window.showWarningMessage('Start a session first: DSH: New Session')
      return
    }
    try {
      const activeIds = await manager.listEnabledPlugins()
      const configuredIds = await ctx.getConfiguredPluginIds()
      const plugins = buildPluginStatuses(activeIds, configuredIds ?? [])
      ctx.view.postMessage({ type: 'showPlugins', plugins, complete: configuredIds !== undefined })
    } catch (error) {
      appendConversationMessage(ctx, { id: `err-${Date.now()}`, role: 'system', text: `Error listing plugins: ${error instanceof Error ? error.message : String(error)}` })
    }
  }))

  disposables.push(vscode.commands.registerCommand('dsh.setApiKey', async () => {
    const apiKey = await vscode.window.showInputBox({
      title: 'Set DeepSeek API Key',
      prompt: 'Leave empty to remove the stored key and use the configured environment variable.',
      password: true,
      ignoreFocusOut: true,
    })
    if (apiKey === undefined) return
    if (apiKey === '') await ctx.secrets.delete('dsh.apiKey')
    else await ctx.secrets.store('dsh.apiKey', apiKey)
    void vscode.window.showInformationMessage(apiKey === '' ? 'Stored DeepSeek API key removed.' : 'DeepSeek API key stored securely.')
  }))

  disposables.push(vscode.commands.registerCommand('dsh.injectContext', async () => {
    const prefix = buildContextPrefix()
    appendConversationMessage(ctx, { id: `ctx-${Date.now()}`, role: 'system', text: `Context:\n${prefix}` })
  }))

  return disposables
}

/**
 * Show the session picker and, on selection, activate that session id.
 * @param ctx - the command context.
 */
async function restorePickedSession(ctx: CommandContext): Promise<void> {
  const id = await pickSession()
  if (id === undefined) return
  await switchSession(ctx, id)
}

async function switchSession(ctx: CommandContext, id: string): Promise<void> {
  if (ctx.manager.sessionId === id) return
  if (ctx.runtimeState.running) {
    void vscode.window.showWarningMessage('Stop the current turn before switching conversations.')
    await publishSessions(ctx)
    return
  }
  try {
    await ensureStarted(ctx)
    ctx.view.postMessage({ type: 'sessionLoading', sessionId: id })
    const conversation = getConversation(ctx, id)
    if (conversation.hydrated) {
      ctx.manager.setSessionId(id)
      ctx.view.postMessage({ type: 'renderMessages', messages: conversation.messages })
      ctx.view.postMessage({ type: 'showUsageMetrics', metrics: conversation.metrics })
    } else {
      conversation.messages.length = 0
      ctx.view.postMessage({ type: 'renderMessages', messages: [] })
      ctx.view.postMessage({ type: 'showUsageMetrics', metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 } })
      await ctx.manager.restoreSession(id)
      conversation.hydrated = true
      conversation.persisted = true
    }
    conversation.updatedAt = Date.now()
    await rememberSession(ctx, id)
    ctx.view.postMessage({ type: 'sessionReady', sessionId: id })
    await publishSessions(ctx)
    ctx.view.show()
  } catch (error) {
    appendConversationMessage(ctx, { id: `err-${Date.now()}`, role: 'system', text: `Failed to restore session: ${error instanceof Error ? error.message : String(error)}` })
  }
}

/**
 * Start the harness manager if not already started. When the user has not
 * configured `dsh.runtimeCommand`, the extension spawns the bundled runtime
 * at `<extension>/runtime/lib/bin.js` with `<extension>/runtime/cordis.yml`,
 * so the extension works with zero external dependencies. A user-configured
 * `runtimeCommand` overrides the bundled runtime.
 * @param ctx - the command context.
 */
async function ensureStarted(ctx: CommandContext): Promise<void> {
  if (ctx.manager.isActive) return
  const config = vscode.workspace.getConfiguration('dsh')
  const userCommand = config.get<string>('runtimeCommand')
  const provider = config.get<string>('provider') ?? 'deepseek-official'
  const model = config.get<string>('model') ?? 'deepseek-v4-flash'
  const apiKeyEnvName = config.get<string>('apiKeyEnv') ?? 'DEEPSEEK_API_KEY'
  const configuredKey = await ctx.secrets.get('dsh.apiKey') ?? ''
  const envKey = process.env[apiKeyEnvName] ?? ''
  const apiKey = configuredKey.length > 0 ? configuredKey : envKey
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  const fallbackCwd = typeof process.cwd === 'function' ? process.cwd() : '/tmp'
  const cwd = (workspaceFolder && workspaceFolder.length > 0) ? workspaceFolder : fallbackCwd
  const sessionRoot = resolveSessionRoot()
  const env = {
    ...process.env,
    [apiKeyEnvName]: apiKey,
    DEEPSEEK_API_KEY: apiKey,
    DSH_CWD: cwd,
    ...(sessionRoot === undefined ? {} : { DSH_SESSION_ROOT: sessionRoot }),
  }
  ctx.log('ensureStarted cwd:', cwd, 'provider:', provider, 'model:', model, 'workspaceFolder:', workspaceFolder, 'userCommand:', userCommand, 'apiKeySet:', apiKey.length > 0)

  if (apiKey.length === 0) {
    const action = await vscode.window.showWarningMessage(
      `DeepSeek API key is not configured. Store it securely or set ${apiKeyEnvName} in the extension host environment.`,
      'Set API Key',
    )
    if (action === 'Set API Key') {
      void vscode.commands.executeCommand('dsh.setApiKey')
    }
    throw new Error('DeepSeek API key is not configured')
  }

  let command: string
  let args: string[]
  if (userCommand !== undefined && userCommand !== '' && userCommand !== 'dsh-jsonrpc-agent') {
    // User-configured external runtime.
    const cordisConfig = config.get<string>('cordisConfig')
    const extraArgs = config.get<string[]>('runtimeArgs') ?? []
    args = [...extraArgs, ...(cordisConfig !== undefined && cordisConfig !== '' ? [cordisConfig] : [])]
    command = userCommand
  } else {
    // Bundled runtime: node <extension>/runtime/lib/bin.js <generated cordis.yml>
    const runtimeBin = vscode.Uri.joinPath(ctx.extensionUri, 'runtime', 'lib', 'bin.js').fsPath
    const runtimeConfig = await ctx.getRuntimeConfigPath()
    command = process.execPath
    args = [runtimeBin, runtimeConfig]
  }
  await ctx.manager.start({ command, args, env, cwd, provider, model })
}

/**
 * Create a webview-message router that translates webview actions into
 * command executions.
 * @returns a handler for {@link ChatViewProvider}.
 */
export function createWebviewMessageRouter(options: RouterOptions): (msg: WebviewToExtensionMessage) => void {
  return (msg) => {
    switch (msg.type) {
      case 'ready':
        void vscode.commands.executeCommand('dsh.refreshSessions')
        break
      case 'sendMessage':
        void vscode.commands.executeCommand('dsh.sendMessage', msg.text)
        break
      case 'approve':
        void vscode.commands.executeCommand('dsh.approveTool', msg.id)
        break
      case 'deny':
        void vscode.commands.executeCommand('dsh.denyTool', msg.id)
        break
      case 'answerQuestion':
        void vscode.commands.executeCommand('dsh.answerQuestion', msg.id, msg.selected, msg.custom)
        break
      case 'openExternal': {
        const uri = vscode.Uri.parse(msg.href)
        if (uri.scheme === 'https' || uri.scheme === 'http' || uri.scheme === 'mailto') {
          void vscode.env.openExternal(uri)
        }
        break
      }
      case 'stop':
        void vscode.commands.executeCommand('dsh.stop')
        break
      case 'newSession':
        void vscode.commands.executeCommand('dsh.newSession')
        break
      case 'switchSession':
        void vscode.commands.executeCommand('dsh.switchSession', msg.sessionId)
        break
      case 'deleteSession':
        void vscode.commands.executeCommand('dsh.deleteSession', msg.sessionId)
        break
      case 'requestContext':
        void vscode.commands.executeCommand('dsh.injectContext')
        break
      case 'setModel': {
        const config = vscode.workspace.getConfiguration('dsh')
        void config.update('model', msg.model, true)
        break
      }
      case 'setThinking': {
        const config = vscode.workspace.getConfiguration('dsh')
        void (async () => {
          await config.update('thinking', msg.thinking, true)
          await options.onSettingsChanged()
        })()
        break
      }
      case 'setReasoningEffort': {
        const config = vscode.workspace.getConfiguration('dsh')
        void (async () => {
          await config.update('reasoningEffort', settingsForReasoningMode(msg.effort).reasoningEffort, true)
          await options.onSettingsChanged()
        })()
        break
      }
      case 'setReasoningMode': {
        const config = vscode.workspace.getConfiguration('dsh')
        const settings = settingsForReasoningMode(msg.mode)
        void (async () => {
          if (msg.mode === 'off') {
            await config.update('reasoningEffort', settings.reasoningEffort, true)
            await config.update('thinking', settings.thinking, true)
          } else {
            await config.update('thinking', settings.thinking, true)
            await config.update('reasoningEffort', settings.reasoningEffort, true)
          }
          await options.onSettingsChanged()
        })()
        break
      }
      case 'listPlugins':
        void vscode.commands.executeCommand('dsh.listEnabledPlugins')
        break
    }
  }
}
