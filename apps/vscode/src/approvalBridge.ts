/**
 * Resolve `approval/ask` and `userQuestion/ask` requests forwarded by the dsh
 * SDK server using controls rendered in the chat view. Each handler returns
 * the wire result shape; the server's approval listener normalizes a
 * thrown error to the fail-closed `'unavailable'`.
 * @module dsh-vscode/approvalBridge
 */

import * as vscode from 'vscode'
import type { ChatMessage, PendingApproval, UserQuestion } from './types'

type UserQuestionAnswer = { selected: string[]; custom?: string }
type PendingUserQuestion = {
  question: UserQuestion
  resolve: (answer: UserQuestionAnswer) => void
}

/**
 * Handler for approval requests originating from the SDK server.
 *
 * Surfaces a QuickPick with "Allow once" / "Deny" options. A dismissal or
 * escape resolves to `'rejected'` (the safer closed outcome short of
 * `'unavailable'`). Resolving with an outcome keeps the agent turn moving.
 */
export class ApprovalBridge {
  private readonly onApprovalShown: (message: ChatMessage) => void
  private readonly onApprovalResolved: (id: string) => void
  private readonly onUserQuestionResolved: (id: string, answer: UserQuestionAnswer) => void
  private readonly pendingApprovals = new Map<string, (outcome: 'allowed-once' | 'rejected') => void>()
  private readonly pendingQuestions = new Map<string, PendingUserQuestion>()

  /**
   * @param onApprovalShown - called when a new approval is surfaced (so the
   * chat view can render the pending decision alongside the turn).
   * @param onApprovalResolved - called when the human answers (so the chat
   * view can dismiss the pending card).
  * @param onUserQuestionResolved - called when a model question is answered.
   */
  constructor(
    onApprovalShown: (message: ChatMessage) => void,
    onApprovalResolved: (id: string) => void,
    onUserQuestionResolved: (id: string, answer: UserQuestionAnswer) => void,
  ) {
    this.onApprovalShown = onApprovalShown
    this.onApprovalResolved = onApprovalResolved
    this.onUserQuestionResolved = onUserQuestionResolved
  }

  /**
   * Handle one `approval/ask` request from the server.
   * @param params - the wire params (toolName, reason, callId, sessionId).
   * @returns the decision; never throws (errors map to `'rejected'`).
   */
  async handleApproval(params: {
    sessionId?: string
    toolName: string
    callId?: string
    reason?: string
  }): Promise<{ outcome: 'allowed-once' | 'rejected' }> {
    const id = params.callId ?? `approval-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const pending: PendingApproval = {
      id,
      toolName: params.toolName,
      ...params.reason !== undefined ? { reason: params.reason } : {},
      ...params.callId !== undefined ? { callId: params.callId } : {},
    }
    this.onApprovalShown({
      id,
      role: 'system',
      text: `Approval requested for tool: ${params.toolName}${params.reason !== undefined ? `\n${params.reason}` : ''}`,
      pendingApproval: pending,
    })

    return new Promise((resolve) => {
      this.pendingApprovals.set(id, (outcome) => {
        this.onApprovalResolved(id)
        resolve({ outcome })
      })
      void this.promptUser(id, params.toolName, params.reason)
    })
  }

  private async promptUser(id: string, toolName: string, reason?: string): Promise<void> {
    const choice = await vscode.window.showQuickPick(['Allow once', 'Deny'], {
      title: `Approve: ${toolName}`,
      placeHolder: reason,
      ignoreFocusOut: true,
    })
    const resolver = this.pendingApprovals.get(id)
    if (resolver === undefined) return
    this.pendingApprovals.delete(id)
    resolver(choice === 'Allow once' ? 'allowed-once' : 'rejected')
  }

  /**
   * Programmatically resolve a pending approval (e.g. from a command).
   * @param id - the approval id from {@link PendingApproval}.
   * @param outcome - the decision to resolve with.
   */
  resolve(id: string, outcome: 'allowed-once' | 'rejected'): void {
    const resolver = this.pendingApprovals.get(id)
    if (resolver === undefined) return
    this.pendingApprovals.delete(id)
    this.onApprovalResolved(id)
    resolver(outcome)
  }

  /**
   * Handle one `userQuestion/ask` request from the server.
   *
  * Questions are presented in order as interactive cards in the chat view.
   * @param params - the wire params (questions, optional sessionId).
   * @returns the structured answer; throws on cancellation (the server maps
   * the rejection to its fail-closed path).
   */
  async handleUserQuestion(params: {
    sessionId?: string
    questions: Array<{
      id: string
      question: string
      header?: string
      detail?: string
      options?: Array<{ label: string; description?: string }>
      multiSelect?: boolean
    }>
  }): Promise<{ answer: { answers: Array<{ id: string; selected: string[]; custom?: string }> } }> {
    if (params.questions.length === 0) throw new Error('no questions in userQuestion/ask')
    const answers: Array<{ id: string; selected: string[]; custom?: string }> = []
    for (const question of params.questions) {
      const id = `question-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      const userQuestion: UserQuestion = {
        id,
        questionId: question.id,
        question: question.question,
        ...(question.header === undefined ? {} : { header: question.header }),
        ...(question.detail === undefined ? {} : { detail: question.detail }),
        ...(question.options === undefined || question.options.length === 0 ? {} : { options: question.options }),
        multiSelect: question.multiSelect === true,
      }
      const answer = await new Promise<UserQuestionAnswer>((resolve) => {
        this.pendingQuestions.set(id, { question: userQuestion, resolve })
        this.onApprovalShown({ id, role: 'assistant', text: '', userQuestion })
      })
      answers.push({ id: question.id, ...answer })
    }
    return { answer: { answers } }
  }

  /** Resolve a model question from the chat view. */
  resolveUserQuestion(id: string, answer: UserQuestionAnswer): void {
    const pending = this.pendingQuestions.get(id)
    if (pending === undefined) return
    const labels = new Set(pending.question.options?.map(option => option.label) ?? [])
    const selected = [...new Set(answer.selected)].filter(label => labels.has(label))
    const custom = answer.custom?.trim()
    const normalized: UserQuestionAnswer = {
      selected: pending.question.multiSelect || custom === undefined || custom === '' ? selected : [],
      ...(custom === undefined || custom === '' ? {} : { custom }),
    }
    if (normalized.selected.length === 0 && normalized.custom === undefined) return
    if (!pending.question.multiSelect && normalized.selected.length > 1) return
    this.pendingQuestions.delete(id)
    this.onUserQuestionResolved(id, normalized)
    pending.resolve(normalized)
  }
}
