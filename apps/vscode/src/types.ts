/**
 * Shared types for the DeepSeek Harness VSCode extension.
 * @module dsh-vscode/types
 */

import type { UsageMetrics } from './usageMetrics'

/** One chat message rendered in the sidebar. */
export interface ChatMessage {
  /** Message identity (dsh message id, or a client-side id for local echoes). */
  id: string
  /** Who produced the message. */
  role: 'user' | 'assistant' | 'system' | 'error' | 'reasoning'
  /** Rendered text content. */
  text: string
  /** Live lifecycle shown on reasoning messages. */
  reasoningStatus?: 'thinking' | 'completed'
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

/** One conversation shown in the sidebar session switcher. */
export interface SessionSummary {
  /** Stable runtime session identity. */
  id: string
  /** Short user-facing label derived from the first user message. */
  title: string
  /** Last known activity time in milliseconds since the Unix epoch. */
  updatedAt: number
}

/** One configured or active runtime plugin shown in the inventory dialog. */
export interface PluginStatus {
  /** Loader entry id without the deployment's `include:` group prefix. */
  id: string
  /** Whether the entry is active in the running Loader tree. */
  enabled: boolean
}

/** Messages flowing from the extension host to the webview. */
export type ExtensionToWebviewMessage =
  | { type: 'renderMessages'; messages: ChatMessage[] }
  | { type: 'appendMessage'; message: ChatMessage }
  | { type: 'updateMessage'; id: string; text: string; reasoningStatus?: 'thinking' | 'completed'; pendingApproval?: PendingApproval }
  | { type: 'approvalResolved'; id: string }
  | { type: 'showUsageMetrics'; metrics: UsageMetrics }
  | { type: 'showPlugins'; plugins: PluginStatus[]; complete: boolean }
  | { type: 'setSessions'; sessions: SessionSummary[]; activeSessionId?: string }
  | { type: 'sessionLoading'; sessionId: string }
  | { type: 'sessionReady'; sessionId: string }
  | { type: 'sessionRunning' }
  | { type: 'sessionEnded' }
  | { type: 'showContext'; text: string }
  | { type: 'error'; message: string }
  | { type: 'clearMessages' }

/** Messages flowing from the webview to the extension host. */
export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'sendMessage'; text: string }
  | { type: 'approve'; id: string }
  | { type: 'deny'; id: string }
  | { type: 'stop' }
  | { type: 'newSession' }
  | { type: 'switchSession'; sessionId: string }
  | { type: 'deleteSession'; sessionId: string }
  | { type: 'requestContext' }
  | { type: 'setModel'; model: string }
  | { type: 'setThinking'; thinking: 'enabled' | 'disabled' }
  | { type: 'setReasoningEffort'; effort: 'low' | 'medium' | 'max' }
  | { type: 'setReasoningMode'; mode: 'off' | 'low' | 'medium' | 'max' }
  | { type: 'listPlugins' }
