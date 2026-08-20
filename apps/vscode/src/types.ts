/**
 * Shared types for the DeepSeek Harness VSCode extension.
 * @module dsh-vscode/types
 */

/** One chat message rendered in the sidebar. */
export interface ChatMessage {
  /** Message identity (dsh message id, or a client-side id for local echoes). */
  id: string
  /** Who produced the message. */
  role: 'user' | 'assistant' | 'system' | 'error' | 'reasoning'
  /** Rendered text content. */
  text: string
  /** Pending approval, when the assistant turn is blocked on a tool decision. */
  pendingApproval?: PendingApproval
}

/** A tool-call decision surfaced by the server for the human to resolve. */
export interface PendingApproval {
  /** Unique id for this approval request (used to match the answer). */
  id: string
  /** Tool name being approved. */
  toolName: string
  /** Optional reason the asker gave. */
  reason?: string
  /** Optional tool call id. */
  callId?: string
}

/** Messages flowing from the extension host to the webview. */
export type ExtensionToWebviewMessage =
  | { type: 'renderMessages'; messages: ChatMessage[] }
  | { type: 'appendMessage'; message: ChatMessage }
  | { type: 'updateMessage'; id: string; text: string; pendingApproval?: PendingApproval }
  | { type: 'approvalResolved'; id: string }
  | { type: 'sessionReady'; sessionId: string }
  | { type: 'sessionEnded' }
  | { type: 'showContext'; text: string }
  | { type: 'error'; message: string }
  | { type: 'clearMessages' }

/** Messages flowing from the webview to the extension host. */
export type WebviewToExtensionMessage =
  | { type: 'sendMessage'; text: string }
  | { type: 'approve'; id: string }
  | { type: 'deny'; id: string }
  | { type: 'newSession' }
  | { type: 'requestContext' }
  | { type: 'setModel'; model: string }
  | { type: 'setThinking'; thinking: 'enabled' | 'disabled' }
  | { type: 'setReasoningEffort'; effort: 'low' | 'medium' | 'max' }
