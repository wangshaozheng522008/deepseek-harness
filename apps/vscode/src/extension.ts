/**
 * Extension entry point. Activates the DeepSeek Harness sidebar view and
 * registers the MVP commands. The extension activates on the
 * `onView:dsh.chatView` trigger (first view show) plus the contributed
 * commands' `when` context.
 * @module dsh-vscode/extension
 */

import * as vscode from 'vscode'
import { ChatViewProvider } from './chatViewProvider'
import { HarnessManager } from './harnessManager'
import { registerCommands, createWebviewMessageRouter, type ConversationState } from './commands'
import type { ChatMessage } from './types'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { parseConfiguredPluginIds } from './pluginInventory'
import type { UsageMetrics } from './usageMetrics'
import { normalizeReasoningSettings, type PersistedReasoningEffort } from './reasoningSettings'

let manager: HarnessManager | undefined

/**
 * Called by VSCode on extension activation.
 * @param context - the extension context for disposables and URIs.
 */
export function activate(context: vscode.ExtensionContext): void {
  void vscode.commands.executeCommand('setContext', 'dsh.activated', true)
  const output = vscode.window.createOutputChannel('DeepSeek Harness')
  output.appendLine('[dsh-vscode] extension activated')
  const conversations = new Map<string, ConversationState>()
  const runtimeState = { running: false }

  const appendMessage = (message: ChatMessage): void => {
    const sessionId = manager?.sessionId
    if (sessionId === undefined) return
    let conversation = conversations.get(sessionId)
    if (conversation === undefined) {
      conversation = {
        messages: [],
        updatedAt: Date.now(),
        hydrated: true,
        persisted: false,
        metrics: { sessionInputTokens: 0, sessionOutputTokens: 0 },
      }
      conversations.set(sessionId, conversation)
    }
    // Deduplicate: subscribeSessionTree replays the full session event history,
    // so the same message may be appended multiple times.
    if (conversation.messages.some(existing => existing.id === message.id)) return
    conversation.messages.push(message)
    conversation.updatedAt = Date.now()
    view.postMessage({ type: 'appendMessage', message })
    if (message.userQuestion !== undefined) view.show()
  }
  const updateMessage = (id: string, text: string, reasoningStatus?: 'thinking' | 'completed'): void => {
    const sessionId = manager?.sessionId
    const conversation = sessionId === undefined ? undefined : conversations.get(sessionId)
    const existing = conversation?.messages.find(message => message.id === id)
    if (existing !== undefined) {
      existing.text = text
      if (reasoningStatus !== undefined) existing.reasoningStatus = reasoningStatus
    }
    if (conversation !== undefined) conversation.updatedAt = Date.now()
    view.postMessage({
      type: 'updateMessage',
      id,
      text,
      ...(reasoningStatus === undefined ? {} : { reasoningStatus }),
    })
  }
  const onApprovalResolved = (id: string): void => {
    view.postMessage({ type: 'approvalResolved', id })
  }
  const onUserQuestionResolved = (
    id: string,
    answer: { selected: string[]; custom?: string },
  ): void => {
    const sessionId = manager?.sessionId
    const conversation = sessionId === undefined ? undefined : conversations.get(sessionId)
    const message = conversation?.messages.find(entry => entry.userQuestion?.id === id)
    if (message?.userQuestion !== undefined) message.userQuestion.answer = answer
    view.postMessage({ type: 'userQuestionResolved', id, ...answer })
  }
  const onSessionStatus = (status: 'idle' | 'running'): void => {
    runtimeState.running = status === 'running'
    void vscode.commands.executeCommand('setContext', 'dsh.running', status === 'running')
    view.postMessage({ type: status === 'idle' ? 'sessionEnded' : 'sessionRunning' })
  }

  const onUsageMetrics = (metrics: UsageMetrics): void => {
    const sessionId = manager?.sessionId
    if (sessionId === undefined) return
    let conversation = conversations.get(sessionId)
    if (conversation === undefined) {
      conversation = { messages: [], updatedAt: Date.now(), hydrated: true, persisted: false, metrics }
      conversations.set(sessionId, conversation)
    } else {
      conversation.metrics = metrics
    }
    view.postMessage({ type: 'showUsageMetrics', metrics })
  }

  manager = new HarnessManager(
    appendMessage,
    updateMessage,
    onApprovalResolved,
    onUserQuestionResolved,
    onSessionStatus,
    onUsageMetrics,
    line => output.appendLine(line),
  )

  const getRuntimeConfigPath = async (): Promise<string> => {
    const baseCordis = vscode.Uri.joinPath(context.extensionUri, 'runtime', 'cordis.yml').fsPath
    const dir = context.globalStorageUri.fsPath
    await mkdir(dir, { recursive: true })
    const out = join(dir, 'cordis.yml')
    const config = vscode.workspace.getConfiguration('dsh')
    const settings = normalizeReasoningSettings(
      config.get<'enabled' | 'disabled'>('thinking') ?? 'enabled',
      config.get<PersistedReasoningEffort>('reasoningEffort') ?? 'max',
    )
    const base = await readFile(baseCordis, 'utf8')
    const patched = base
      .replace(/thinking:\s*\w+/, `thinking: ${settings.thinking}`)
      .replace(/reasoningEffort:\s*\w+/, `reasoningEffort: ${settings.reasoningEffort}`)
    await writeFile(out, patched, 'utf8')
    return out
  }

  const onSettingsChanged = async (): Promise<void> => {
    await getRuntimeConfigPath()
  }

  const view = new ChatViewProvider(context.extensionUri, createWebviewMessageRouter({ getRuntimeConfigPath, onSettingsChanged }))

  const getConfiguredPluginIds = async (): Promise<string[] | undefined> => {
    const config = vscode.workspace.getConfiguration('dsh')
    const userCommand = config.get<string>('runtimeCommand')
    let configPath: string
    if (userCommand !== undefined && userCommand !== '' && userCommand !== 'dsh-jsonrpc-agent') {
      const configuredPath = config.get<string>('cordisConfig')
      if (configuredPath === undefined || configuredPath === '') return undefined
      const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd()
      configPath = isAbsolute(configuredPath) ? configuredPath : resolve(workspaceRoot, configuredPath)
    } else {
      configPath = await getRuntimeConfigPath()
    }
    return parseConfiguredPluginIds(await readFile(configPath, 'utf8'))
  }

  context.subscriptions.push(...registerCommands({
    manager,
    view,
    conversations,
    runtimeState,
    extensionUri: context.extensionUri,
    globalStorageUri: context.globalStorageUri,
    secrets: context.secrets,
    workspaceState: context.workspaceState,
    getRuntimeConfigPath,
    getConfiguredPluginIds,
    log: (...values) => output.appendLine(values.map(v => typeof v === 'string' ? v : JSON.stringify(v)).join(' ')),
  }))
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('dsh.chatView', view, { webviewOptions: { retainContextWhenHidden: true } }),
  )

  context.subscriptions.push({
    dispose: async () => {
      await manager?.close()
    },
  })
}

/**
 * Called by VSCode on extension deactivation. Tears down the runtime.
 */
export async function deactivate(): Promise<void> {
  await manager?.close()
}
