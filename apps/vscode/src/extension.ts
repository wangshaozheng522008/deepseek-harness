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
import { registerCommands, createWebviewMessageRouter } from './commands'
import type { ChatMessage } from './types'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

let manager: HarnessManager | undefined

/**
 * Called by VSCode on extension activation.
 * @param context - the extension context for disposables and URIs.
 */
export function activate(context: vscode.ExtensionContext): void {
  void vscode.commands.executeCommand('setContext', 'dsh.activated', true)
  const output = vscode.window.createOutputChannel('DeepSeek Harness')
  output.appendLine('[dsh-vscode] extension activated')
  const messages: ChatMessage[] = []

  const appendMessage = (message: ChatMessage): void => {
    messages.push(message)
    view.postMessage({ type: 'appendMessage', message })
  }
  const updateMessage = (id: string, text: string): void => {
    const existing = messages.find(m => m.id === id)
    if (existing !== undefined) existing.text = text
    view.postMessage({ type: 'updateMessage', id, text })
  }
  const onApprovalResolved = (id: string): void => {
    view.postMessage({ type: 'approvalResolved', id })
  }
  const onSessionStatus = (status: 'idle' | 'running'): void => {
    void vscode.commands.executeCommand('setContext', 'dsh.running', status === 'running')
    if (status === 'idle') view.postMessage({ type: 'sessionEnded' })
  }

  manager = new HarnessManager(appendMessage, updateMessage, onApprovalResolved, onSessionStatus, line => output.appendLine(line))

  const getRuntimeConfigPath = async (): Promise<string> => {
    const baseCordis = vscode.Uri.joinPath(context.extensionUri, 'runtime', 'cordis.yml').fsPath
    const dir = context.globalStorageUri.fsPath
    await mkdir(dir, { recursive: true })
    const out = join(dir, 'cordis.yml')
    const config = vscode.workspace.getConfiguration('dsh')
    const thinking = config.get<'enabled' | 'disabled'>('thinking') ?? 'enabled'
    const reasoningEffort = config.get<'low' | 'medium' | 'max'>('reasoningEffort') ?? 'max'
    const base = await readFile(baseCordis, 'utf8')
    const patched = base
      .replace(/thinking:\s*\w+/, `thinking: ${thinking}`)
      .replace(/reasoningEffort:\s*\w+/, `reasoningEffort: ${reasoningEffort}`)
    await writeFile(out, patched, 'utf8')
    return out
  }

  const onSettingsChanged = async (): Promise<void> => {
    await getRuntimeConfigPath()
    view.postMessage({ type: 'appendMessage', message: { id: `sys-${Date.now()}`, role: 'system', text: 'Settings updated. Start a new session to apply model or reasoning changes.' } })
  }

  const view = new ChatViewProvider(context.extensionUri, createWebviewMessageRouter({ getRuntimeConfigPath, onSettingsChanged }))

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('dsh.chatView', view, { webviewOptions: { retainContextWhenHidden: true } }),
  )
  context.subscriptions.push(...registerCommands({
    manager,
    view,
    messages,
    extensionUri: context.extensionUri,
    globalStorageUri: context.globalStorageUri,
    getRuntimeConfigPath,
    log: (...values) => output.appendLine(values.map(v => typeof v === 'string' ? v : JSON.stringify(v)).join(' ')),
  }))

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
