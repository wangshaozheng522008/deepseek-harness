/**
 * Bridge approval and user-questions capabilities to a connected SDK client.
 * The server forwards `ctx.approval.request()` and `ctx.userQuestions.ask()`
 * calls as JSON-RPC requests (`approval/ask`, `userQuestion/ask`) so an
 * out-of-process client (a VSCode extension, the Python SDK) can surface
 * them in its own UI. A client rejection or closure resolves fail-closed:
 * the approval waterfall returns `'unavailable'`, the question provider
 * throws `UserQuestionError('NO_PROVIDER')`-equivalent.
 *
 * @module @deepseek-ai/dsh-sdk-jsonrpc-server/approval-bridge
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { JsonRpcTransportPeer } from '@deepseek-ai/dsh-sdk-protocol'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type { ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type {
  AskUserQuestionAnswer,
  AskUserQuestionRequest,
  UserQuestionProvider,
} from '@deepseek-ai/dsh-user-questions'

/** Normalized request param sent to the client for one approval decision. */
interface ApprovalAskWireParams {
  sessionId: string
  toolName: string
  callId?: string | undefined
  reason?: string | undefined
}

/** Normalized request param sent to the client for one user-questions prompt. */
interface UserQuestionAskWireParams {
  sessionId?: string
  questions: AskUserQuestionRequest['questions']
}

/** Normalize a `CallId`-branded value to its wire string, when present. */
function wireCallId(callId: ApprovalRequest['callId']): string | undefined {
  return callId === undefined ? undefined : String(callId)
}

/**
 * Wire the approval waterfall and the user-questions provider to the SDK
 * transport peer. Returns a disposer that removes both registrations.
 *
 * The approval listener registers on the root context (no agent scope) so it
 * receives every agent's requests; it short-circuits the waterfall by
 * returning the client outcome without calling `next()`, mirroring a
 * dedicated UI answerer. The user-questions provider is registered on the
 * `UserQuestionService` and unregistered on disposal; only one provider may be
 * active per context, so this bridge fails if another is already registered.
 *
 * @param ctx - the booted harness context exposing `approval` and `userQuestions`.
 * @param transport - the JSON-RPC peer to forward requests over.
 * @returns a disposer that unregisters both contributions.
 */
export function bridgeApprovalAndQuestions(ctx: Context, transport: JsonRpcTransportPeer): () => void {
  // Approval: short-circuit the waterfall by resolving the client's decision.
  const removeApprovalListener = ctx.on('approval/request', async (req: ApprovalRequest): Promise<ApprovalOutcome> => {
    const params: ApprovalAskWireParams = {
      sessionId: String(req.agent.session.id),
      toolName: req.toolName,
      ...req.callId !== undefined ? { callId: wireCallId(req.callId) } : {},
      ...req.reason !== undefined ? { reason: req.reason } : {},
    }
    try {
      const result = await transport.request('approval/ask', params) as { outcome?: ApprovalOutcome } | undefined
      const outcome = result?.outcome
      // Normalize an unrecognized wire return to fail-closed, matching the
      // service's own rogue-answerer normalization.
      const VOCAB: readonly ApprovalOutcome[] = ['allowed-once', 'rejected', 'cancelled', 'unavailable']
      return outcome !== undefined && VOCAB.includes(outcome) ? outcome : 'unavailable'
    } catch {
      return 'unavailable'
    }
  })

  // User questions: become the single active provider, forwarding to the client.
  // Guard against a context without the user-questions service (tests, minimal
  // deployments): the bridge degrades to approval-only in that case.
  const userQuestions = ctx.get('userQuestions')
  let providerDisposer: (() => void) | undefined
  if (userQuestions !== undefined && typeof userQuestions.registerProvider === 'function') {
    const provider: UserQuestionProvider = {
      async ask(request: AskUserQuestionRequest): Promise<AskUserQuestionAnswer> {
        const agent: Agent | undefined = request.agent
        const params: UserQuestionAskWireParams = {
          ...agent !== undefined ? { sessionId: String(agent.session.id) } : {},
          questions: request.questions,
        }
        const result = await transport.request('userQuestion/ask', params) as { answer?: AskUserQuestionAnswer } | undefined
        if (result?.answer === undefined) {
          throw new Error('userQuestion/ask returned no answer')
        }
        return result.answer
      },
    }
    providerDisposer = userQuestions.registerProvider(provider)
  }

  return () => {
    removeApprovalListener()
    providerDisposer?.()
  }
}
