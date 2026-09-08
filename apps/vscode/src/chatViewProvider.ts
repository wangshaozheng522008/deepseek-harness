/**
 * Sidebar chat view backed by a webview. The extension host owns the
 * {@link HarnessManager}; this provider renders messages and forwards input
 * events (sendMessage / approve / deny) back to the manager via the command
 * registry.
 * @module dsh-vscode/chatViewProvider
 */

import * as vscode from 'vscode'
import type { ChatMessage, ExtensionToWebviewMessage, WebviewToExtensionMessage } from './types'
import { normalizeReasoningSettings, type PersistedReasoningEffort } from './reasoningSettings'

/**
 * WebviewViewProvider that hosts the chat UI in the activity bar sidebar.
 * Messages flow both ways: the extension posts {@link ExtensionToWebviewMessage}
 * updates; the webview posts {@link WebviewToExtensionMessage} user actions.
 */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined
  private readonly extensionUri: vscode.Uri
  private readonly onWebviewMessage: (msg: WebviewToExtensionMessage) => void

  /**
   * @param extensionUri - the extension root URI, used to resolve webview assets.
   * @param onWebviewMessage - handler for messages from the webview.
   */
  constructor(extensionUri: vscode.Uri, onWebviewMessage: (msg: WebviewToExtensionMessage) => void) {
    this.extensionUri = extensionUri
    this.onWebviewMessage = onWebviewMessage
  }

  /**
   * Required VSCode callback: resolve the webview view when first shown.
   * @param webviewView - the view to populate.
   */
  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    }
    webviewView.webview.html = this.getHtml(webviewView.webview)
    webviewView.webview.onDidReceiveMessage((msg) => {
      this.onWebviewMessage(msg as WebviewToExtensionMessage)
    })
  }

  /**
   * Post a message to the webview (no-op if the view is not yet resolved).
   * @param message - the typed message to send.
   */
  postMessage(message: ExtensionToWebviewMessage): void {
    void this.view?.webview.postMessage(message)
  }

  /** Show the view in the sidebar (reveals the activity bar if hidden). */
  show(): void {
    this.view?.show?.(true)
  }

  /**
   * Build the webview HTML. Loads the compiled chat.js and chat.css from the
   * extension's media/ directory.
   * @param webview - the webview whose `asWebviewUri` resolves resource URIs.
   * @returns the HTML string for the webview.
   */
  private getHtml(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.js'))
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'chat.css'))
    const markedUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'vendor', 'marked.umd.js'))
    const purifyUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'vendor', 'purify.min.js'))
    const config = vscode.workspace.getConfiguration('dsh')
    const model = config.get<string>('model') ?? 'deepseek-v4-flash'
    const reasoning = normalizeReasoningSettings(
      config.get<'enabled' | 'disabled'>('thinking') ?? 'enabled',
      config.get<PersistedReasoningEffort>('reasoningEffort') ?? 'max',
    )
    const { thinking, reasoningEffort: effort } = reasoning
    const workspaceName = escapeHtml(vscode.workspace.name ?? 'Workspace')
    const modelLabel = model === 'deepseek-v4-pro' ? 'DeepSeek-V4-Pro' : 'DeepSeek-V4-Flash'
    const cacheBust = Date.now().toString()
    const nonce = getNonce()
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri.toString()}?v=${cacheBust}" />
  <title>DeepSeek Harness</title>
</head>
<body>
  <div class="session-bar">
    <select id="session-select" aria-label="Conversation" title="Switch conversation">
      <option value="">No conversations</option>
    </select>
    <button id="new-session" class="icon-button" type="button" title="New conversation" aria-label="New conversation">+</button>
    <button id="delete-session" class="icon-button" type="button" title="Delete conversation" aria-label="Delete conversation" disabled>&#128465;</button>
  </div>
  <div class="metrics-bar" aria-label="Conversation usage">
    <div class="metric" title="Current session context tokens divided by the model context window">
      <span class="metric-label">Context</span>
      <div class="metric-content"><strong id="context-usage">--</strong><span id="context-detail">-- / --</span></div>
    </div>
    <div class="metric" title="Provider-reported input and output tokens used in this session">
      <span class="metric-label">Session</span>
      <div class="metric-content token-split"><span>In <strong id="session-input-tokens">--</strong></span><span>Out <strong id="session-output-tokens">--</strong></span></div>
    </div>
    <div class="metric" title="Cache-read tokens divided by all prompt tokens in this session">
      <span class="metric-label">Cache hit</span>
      <div class="metric-content"><strong id="cache-hit">--</strong></div>
    </div>
  </div>
  <div id="messages" class="messages"></div>
  <div id="input-bar" class="input-bar">
    <div class="composer-meta">
      <span class="workspace-chip" title="Current workspace"><span class="folder-icon" aria-hidden="true"></span>${workspaceName}</span>
    </div>
    <textarea id="input" placeholder="Describe what you want to build" rows="3"></textarea>
    <div class="composer-toolbar">
      <button id="plugin-btn" class="round-button add-button" type="button" title="Plugins" aria-label="Plugins">+</button>
      <span class="toolbar-spacer"></span>
      <div class="menu-anchor model-anchor">
        <button id="model-menu-button" class="control-pill model-pill" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="model-menu">
          <span id="model-label">${modelLabel}</span><span id="effort-label">${thinking === 'disabled' ? 'Off' : effort[0].toUpperCase() + effort.slice(1)}</span><span class="chevron" aria-hidden="true"></span>
        </button>
        <div id="model-menu" class="control-menu model-menu" role="menu" hidden>
          <span class="menu-heading">Model</span>
          <button class="menu-option compact${model === 'deepseek-v4-flash' ? ' selected' : ''}" type="button" role="menuitemradio" aria-checked="${model === 'deepseek-v4-flash'}" data-model="deepseek-v4-flash"><span>DeepSeek-V4-Flash</span><span class="checkmark" aria-hidden="true"></span></button>
          <button class="menu-option compact${model === 'deepseek-v4-pro' ? ' selected' : ''}" type="button" role="menuitemradio" aria-checked="${model === 'deepseek-v4-pro'}" data-model="deepseek-v4-pro"><span>DeepSeek-V4-Pro</span><span class="checkmark" aria-hidden="true"></span></button>
          <span class="menu-heading effort-heading">Reasoning effort</span>
          <div class="effort-options" role="group" aria-label="Reasoning effort">
            <button class="effort-option${thinking === 'disabled' ? ' selected' : ''}" type="button" data-reasoning-mode="off">Off</button>
            <button class="effort-option${thinking === 'enabled' && effort === 'low' ? ' selected' : ''}" type="button" data-reasoning-mode="low">Low</button>
            <button class="effort-option${thinking === 'enabled' && effort === 'high' ? ' selected' : ''}" type="button" data-reasoning-mode="medium">Medium</button>
            <button class="effort-option${thinking === 'enabled' && effort === 'max' ? ' selected' : ''}" type="button" data-reasoning-mode="max">Max</button>
          </div>
        </div>
      </div>
      <button id="send" class="round-button send-button" type="button" title="Send" aria-label="Send" disabled><span class="action-icon" aria-hidden="true">&#8593;</span></button>
    </div>
  </div>
  <div id="plugin-dialog" class="dialog-backdrop" hidden>
    <section class="plugin-dialog" role="dialog" aria-modal="true" aria-labelledby="plugin-dialog-title">
      <header class="dialog-header">
        <div>
          <h2 id="plugin-dialog-title">Runtime plugins</h2>
          <p id="plugin-summary"></p>
        </div>
        <button id="plugin-close" class="icon-button" type="button" title="Close" aria-label="Close">&#215;</button>
      </header>
      <div id="plugin-list" class="plugin-list"></div>
      <p id="plugin-incomplete" class="plugin-incomplete" hidden>Only active plugins are available because this runtime does not expose its configured plugin list.</p>
    </section>
  </div>
  <script nonce="${nonce}" src="${purifyUri.toString()}?v=${cacheBust}"></script>
  <script nonce="${nonce}" src="${markedUri.toString()}?v=${cacheBust}"></script>
  <script nonce="${nonce}" src="${scriptUri.toString()}?v=${cacheBust}"></script>
</body>
</html>`
  }
}

/** Generate a short random nonce for the Content-Security-Policy. */
function getNonce(): string {
  let text = ''
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length))
  }
  return text
}

/** Escape dynamic workspace text before interpolating it into Webview HTML. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>'"]/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character)
}

/** Re-export ChatMessage for consumers that import from this module. */
export type { ChatMessage }
