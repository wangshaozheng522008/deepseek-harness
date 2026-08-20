/**
 * Register the seven MVP commands. Each command returns a disposable so the
 * extension can dispose them on deactivation.
 * @module dsh-vscode/commands
 */

import * as vscode from 'vscode'
import type { HarnessManager } from './harnessManager'
import type { ChatViewProvider } from './chatViewProvider'
import type { ChatMessage, WebviewToExtensionMessage } from './types'
import { buildContextPrefix } from './contextProvider'
import { pickSession } from './sessionStore'

/** Factory returning a registration function bound to the given manager and view. */
export interface CommandContext {
  /** The harness manager driving the SDK client. */
  manager: HarnessManager
  /** The chat view provider receiving rendered messages. */
  view: ChatViewProvider
  /** The messages accumulator (kept for full re-renders). */
  messages: ChatMessage[]
  /** The extension root URI, used to resolve the bundled runtime path. */
  extensionUri: vscode.Uri
  /** Global storage URI for writable runtime artifacts (e.g. generated cordis.yml). */
  globalStorageUri: vscode.Uri
  /** Returns the path to a generated cordis.yml that reflects current settings. */
  getRuntimeConfigPath: () => Promise<string>
  /** Diagnostic logger. */
  log: (...values: unknown[]) => void
}

const clearMessages = (ctx: CommandContext): void => {
  ctx.messages.length = 0
  ctx.view.postMessage({ type: 'clearMessages' })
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
    try {
      await ensureStarted(ctx)
    } catch (error) {
      ctx.view.postMessage({ type: 'appendMessage', message: { id: `err-${Date.now()}`, role: 'system', text: `Failed to start harness runtime: ${String(error)}` } })
      return
    }
    const sessionId = manager.newSession()
    clearMessages(ctx)
    ctx.view.postMessage({ type: 'sessionReady', sessionId })
    ctx.view.postMessage({ type: 'appendMessage', message: { id: `sys-${Date.now()}`, role: 'system', text: `New session: ${sessionId}` } })
    ctx.view.show()
  }))

  disposables.push(vscode.commands.registerCommand('dsh.sendMessage', async (text?: string) => {
    if (!manager.isActive) {
      void vscode.window.showWarningMessage('Start a session first: DSH: New Session')
      return
    }
    const body = text ?? await vscode.window.showInputBox({ prompt: 'Message' })
    if (body === undefined || body === '') return
    ctx.view.postMessage({ type: 'appendMessage', message: { id: `user-${Date.now()}`, role: 'user', text: body } })
    void vscode.commands.executeCommand('setContext', 'dsh.running', true)
    try {
      await manager.sendMessage(body)
    } catch (error) {
      const details = error instanceof Error && error.stack !== undefined ? `${error.message}\n${error.stack}` : String(error)
      ctx.view.postMessage({ type: 'appendMessage', message: { id: `err-${Date.now()}`, role: 'system', text: `Error: ${details}` } })
      void vscode.commands.executeCommand('setContext', 'dsh.running', false)
    }
  }))

  disposables.push(vscode.commands.registerCommand('dsh.listSessions', async () => {
    await restorePickedSession(ctx)
  }))

  disposables.push(vscode.commands.registerCommand('dsh.restoreSession', async () => {
    await restorePickedSession(ctx)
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

  disposables.push(vscode.commands.registerCommand('dsh.injectContext', async () => {
    const prefix = buildContextPrefix()
    ctx.view.postMessage({ type: 'showContext', text: prefix })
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
  ctx.manager.setSessionId(id)
  ctx.messages.length = 0
  ctx.view.postMessage({ type: 'sessionReady', sessionId: id })
  ctx.view.postMessage({ type: 'appendMessage', message: { id: `sys-${Date.now()}`, role: 'system', text: `Restored session: ${id}` } })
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
  const configuredKey = config.get<string>('apiKey') ?? ''
  const envKey = process.env[apiKeyEnvName] ?? ''
  const apiKey = configuredKey.length > 0 ? configuredKey : envKey
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
  const fallbackCwd = typeof process.cwd === 'function' ? process.cwd() : '/tmp'
  const cwd = (workspaceFolder && workspaceFolder.length > 0) ? workspaceFolder : fallbackCwd
  const env = { ...process.env, [apiKeyEnvName]: apiKey }
  ctx.log('ensureStarted cwd:', cwd, 'provider:', provider, 'model:', model, 'workspaceFolder:', workspaceFolder, 'userCommand:', userCommand, 'apiKeySet:', apiKey.length > 0)

  if (apiKey.length === 0) {
    const action = await vscode.window.showWarningMessage(
      'DeepSeek API key is not configured. Set it in Settings (dsh.apiKey) or via the DEEPSEEK_API_KEY environment variable.',
      'Open Settings',
    )
    if (action === 'Open Settings') {
      void vscode.commands.executeCommand('workbench.action.openSettings', 'dsh.apiKey')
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
      case 'sendMessage':
        void vscode.commands.executeCommand('dsh.sendMessage', msg.text)
        break
      case 'approve':
        void vscode.commands.executeCommand('dsh.approveTool', msg.id)
        break
      case 'deny':
        void vscode.commands.executeCommand('dsh.denyTool', msg.id)
        break
      case 'newSession':
        void vscode.commands.executeCommand('dsh.newSession')
        break
      case 'requestContext':
        void vscode.commands.executeCommand('dsh.injectContext')
        break
      case 'setModel': {
        const config = vscode.workspace.getConfiguration('dsh')
        void config.update('model', msg.model, true)
        options.onSettingsChanged()
        break
      }
      case 'setThinking': {
        const config = vscode.workspace.getConfiguration('dsh')
        void config.update('thinking', msg.thinking, true)
        options.onSettingsChanged()
        break
      }
      case 'setReasoningEffort': {
        const config = vscode.workspace.getConfiguration('dsh')
        void config.update('reasoningEffort', msg.effort, true)
        options.onSettingsChanged()
        break
      }
    }
  }
}
