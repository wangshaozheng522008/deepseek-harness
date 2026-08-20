/**
 * Sidebar chat view backed by a webview. The extension host owns the
 * {@link HarnessManager}; this provider renders messages and forwards input
 * events (sendMessage / approve / deny) back to the manager via the command
 * registry.
 * @module dsh-vscode/chatViewProvider
 */

import * as vscode from 'vscode'
import type { ChatMessage, ExtensionToWebviewMessage, WebviewToExtensionMessage } from './types'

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
    const nonce = getNonce()
    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${styleUri.toString()}" />
  <title>DeepSeek Harness</title>
</head>
<body>
  <div id="settings-bar" class="settings-bar">
    <select id="model-select" title="Model">
      <option value="deepseek-v4-flash">deepseek-v4-flash</option>
      <option value="deepseek-v4">deepseek-v4</option>
      <option value="deepseek-r1">deepseek-r1</option>
      <option value="deepseek-chat">deepseek-chat</option>
    </select>
    <select id="thinking-select" title="Thinking">
      <option value="enabled">thinking: on</option>
      <option value="disabled">thinking: off</option>
    </select>
    <select id="effort-select" title="Reasoning effort">
      <option value="low">effort: low</option>
      <option value="medium">effort: medium</option>
      <option value="max">effort: max</option>
    </select>
  </div>
  <div id="messages" class="messages"></div>
  <div id="input-bar" class="input-bar">
    <textarea id="input" placeholder="Ask DeepSeek Harness..." rows="2"></textarea>
    <button id="send" type="button">Send</button>
  </div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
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

/** Re-export ChatMessage for consumers that import from this module. */
export type { ChatMessage }
