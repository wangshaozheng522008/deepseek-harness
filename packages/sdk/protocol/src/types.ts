/**
 * Named wire types for the DeepSeek Harness SDK runtime protocol: the six
 * request/result pairs and the four server-to-client notification payloads
 * exchanged over the newline-delimited JSON-RPC stdio transport. The server
 * plugin (`@deepseek-ai/dsh-sdk-jsonrpc-server`) and SDK clients share these shapes;
 * `serverInfo.name` stays the wire-stable `deepseek-harness-sdk-runtime`.
 *
 * @module @deepseek-ai/dsh-sdk-protocol/types
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { SubagentStopReason } from '@deepseek-ai/dsh-subagent'

/** Parameters for the process-wide SDK handshake. */
export interface InitializeParams {
  /** Working directory recorded on every SDK-created session's header. */
  cwd: string
  /** Provider route every SDK-created agent runs on. */
  provider: string
  /** Model name every SDK-created agent runs on (the server may mount a fallback adapter; see `HarnessSdkJsonRpcServer.initialize`). */
  model: string
  /** Optional positive output-token cap inherited by SDK-created agents and their in-process descendants. */
  maxTokens?: number
}

/** Wire-stable server identity returned by initialization. */
export interface InitializeResult {
  /** Wire-stable server identity (`deepseek-harness-sdk-runtime`) and version. */
  serverInfo: { name: string; version: string }
}

/** One user turn on one SDK session. */
export interface SessionPromptParams {
  /** The SDK-side session id; an unknown id lazily creates the agent+session pair. */
  sessionId: string
  /** The prompt content blocks, sent verbatim as the user message. */
  contentBlocks: ContentBlock[]
  /** Model snapshot for the turn created by this message; later UI changes cannot affect that turn. */
  model?: string
}

/** Durable enqueue receipt for one prompt. */
export interface SessionPromptResult {
  /** Identity of the queued user message. */
  messageId: string
}

/** Parameters for reading one session's complete validated event log. */
export interface SessionHistoryParams {
  /** Session whose history should be read. */
  sessionId: string
}

/** Complete logical event history for one session. */
export interface SessionHistoryResult {
  /** Validated contiguous events in log order. */
  events: SessionEvent[]
}

/** Parameters for stopping one session's active turn. */
export interface SessionCancelParams {
  /** Live SDK-owned session to stop. */
  sessionId: string
}

/** Acceptance receipt for a session cancellation request. */
export interface SessionCancelResult {
  /** Always true after the request reaches a known live session. */
  accepted: true
}

/** Empty parameters for enumerating active loader entries. */
export type LoaderListParams = Record<string, never>

/** Active loader entry ids in loader order. */
export type LoaderListResult = string[]

/** Deployment-mapped SDK outcome: `ok` for an accepted result, `error` otherwise. */
export type SdkRunStatus = 'ok' | 'error'

/** `session.event` payload: one session-log event, streamed as it is recorded. */
export interface SessionEventNotification {
  /** Session the event belongs to (every session in the runtime, not only SDK-created ones). */
  sessionId: string
  /** The full session-log event envelope. */
  event: SessionEvent
}

/** Whole-agent lifecycle state for one session. */
export interface SessionStatusNotification {
  /** Session whose live agent changed status. */
  sessionId: string
  /** The whole-agent state after the transition. */
  status: 'idle' | 'running'
}

/** `subagent.started` payload: an in-runtime child session was created. */
export interface SubagentStartedNotification {
  /** The delegating session. */
  parentSessionId: string
  /** The new child session. */
  childSessionId: string
}

/** `subagent.finished` payload: an in-process subagent run ended (remote runs are not reported). */
export interface SubagentFinishedNotification {
  /** Subagent provider name that ran the child. */
  provider: string
  /** The child agent's id (equals {@link childSessionId} for local runs). */
  agentId: string
  /** The delegating session. */
  parentSessionId: string
  /** The child session. */
  childSessionId: string
  /** Deployment-mapped run outcome. */
  status: SdkRunStatus
  /** The provider-reported stop reason. */
  stopReason: SubagentStopReason
  /** The child's selected assistant output; absent when the child produced none. */
  lastAssistantMessage?: ContentBlock[]
}

/** Server-to-client notifications by JSON-RPC method name. */
export interface HarnessSdkNotificationMap {
  'session.event': SessionEventNotification
  'session.status': SessionStatusNotification
  'subagent.started': SubagentStartedNotification
  'subagent.finished': SubagentFinishedNotification
}

/**
 * Closed approval outcomes mirrored from `@deepseek-ai/dsh-user-approval` so
 * this protocol package stays free of cordis/service imports (browser type
 * chains consume it without the Context augmentation). Keep in sync with
 * `ApprovalOutcome`.
 */
export type SdkApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

/** One selectable answer offered to the user (mirrors `AskUserQuestionOption`). */
export interface SdkAskUserQuestionOption {
  /** User-facing label. */
  label: string
  /** Optional extra context rendered by capable UIs. */
  description?: string
}

/** One question in a user-questions request (mirrors `AskUserQuestionItem`). */
export interface SdkAskUserQuestionItem {
  /** Stable caller-provided question id, echoed in the answer. */
  id: string
  /** The question to display. */
  question: string
  /** Optional supporting detail rendered with the question but kept out of option labels. */
  detail?: string
  /** Optional short heading/group label. */
  header?: string
  /** Optional choices the UI can render as a menu. */
  options?: SdkAskUserQuestionOption[]
  /** Whether more than one option may be selected. Defaults to single-select. */
  multiSelect?: boolean
}

/** Answer to one question (mirrors `AskUserQuestionAnswerItem`). */
export interface SdkAskUserQuestionAnswerItem {
  /** The answered question id. */
  id: string
  /** Selected option labels. May accompany custom text for a multi-select question. */
  selected: string[]
  /** Optional free-text "Other" answer. */
  custom?: string
}

/** The human's answer (mirrors `AskUserQuestionAnswer`). */
export interface SdkAskUserQuestionAnswer {
  /** Structured answers keyed by question id. */
  answers: SdkAskUserQuestionAnswerItem[]
}

/**
 * `approval/ask` payload: the server asks the client to decide one approval
 * request surfaced by `ctx.approval.request()`. The client resolves with an
 * `ApprovalAskResult`; a rejection becomes a fail-closed `'unavailable'`.
 */
export interface ApprovalAskParams {
  /** Session whose agent raised the request (routes the UI answer). */
  sessionId: string
  /** The tool the question is about. */
  toolName: string
  /** The exact tool call being decided, when the asker had one. */
  callId?: string
  /** The asker's human-readable explanation of why it is asking. */
  reason?: string
}

/** Client-side decision for one {@link ApprovalAskParams}. */
export interface ApprovalAskResult {
  /** The closed outcome; `'allowed-once'` is the only grant. */
  outcome: SdkApprovalOutcome
}

/**
 * `userQuestion/ask` payload: the server forwards one `ctx.userQuestions.ask()`
 * call so the client's UI can collect the human's answer.
 */
export interface UserQuestionAskParams {
  /** Session whose agent asked (absent for non-agent callers). */
  sessionId?: string
  /** The questions to display. */
  questions: SdkAskUserQuestionItem[]
}

/** Client-side answer for one {@link UserQuestionAskParams}. */
export interface UserQuestionAskResult {
  /** The human's structured answer. */
  answer: SdkAskUserQuestionAnswer
}

/** Server-to-client request methods with their param and result shapes. */
export interface HarnessSdkServerRequestMap {
  'approval/ask': { params: ApprovalAskParams; result: ApprovalAskResult }
  'userQuestion/ask': { params: UserQuestionAskParams; result: UserQuestionAskResult }
}

/** Client-to-server request methods with their param and result shapes. */
export interface HarnessSdkRequestMap {
  'initialize': { params: InitializeParams; result: InitializeResult }
  'session/prompt': { params: SessionPromptParams; result: SessionPromptResult }
  'session/history': { params: SessionHistoryParams; result: SessionHistoryResult }
  'session/cancel': { params: SessionCancelParams; result: SessionCancelResult }
  'loader/list': { params: LoaderListParams; result: LoaderListResult }
  'shutdown': { params: undefined; result: Record<string, never> }
}
