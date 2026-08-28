/**
 * Resolve `approval/ask` and `userQuestion/ask` requests forwarded by the dsh
 * SDK server using VSCode-native UI (QuickPick / InputBox). Each handler
 * returns the wire result shape; the server's approval listener normalizes a
 * thrown error to the fail-closed `'unavailable'`.
 * @module dsh-vscode/approvalBridge
 */

import * as vscode from 'vscode'
import type { ChatMessage, PendingApproval } from './types'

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
  private readonly pendingApprovals = new Map<string, (outcome: 'allowed-once' | 'rejected') => void>()

  /**
   * @param onApprovalShown - called when a new approval is surfaced (so the
   * chat view can render the pending decision alongside the turn).
   * @param onApprovalResolved - called when the human answers (so the chat
   * view can dismiss the pending card).
   */
  constructor(
    onApprovalShown: (message: ChatMessage) => void,
    onApprovalResolved: (id: string) => void,
  ) {
    this.onApprovalShown = onApprovalShown
    this.onApprovalResolved = onApprovalResolved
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
  * Questions are presented in order. Choice questions use QuickPick and
  * honor multi-select; questions without choices use free-text input.
   * @param params - the wire params (questions, optional sessionId).
   * @returns the structured answer; throws on cancellation (the server maps
   * the rejection to its fail-closed path).
   */
  async handleUserQuestion(params: {
    sessionId?: string
    questions: Array<{
      id: string
      question: string
      detail?: string
      options?: Array<{ label: string; description?: string }>
      multiSelect?: boolean
    }>
  }): Promise<{ answer: { answers: Array<{ id: string; selected: string[]; custom?: string }> } }> {
    if (params.questions.length === 0) throw new Error('no questions in userQuestion/ask')
    const answers: Array<{ id: string; selected: string[]; custom?: string }> = []
    for (const question of params.questions) {
      if (question.options !== undefined && question.options.length > 0) {
        const items = question.options.map(option => ({ label: option.label, description: option.description }))
        if (question.multiSelect === true) {
          const picks = await vscode.window.showQuickPick(items, {
            title: question.question,
            placeHolder: question.detail,
            ignoreFocusOut: true,
            canPickMany: true,
          })
          if (picks === undefined) throw new Error('user cancelled the question')
          answers.push({ id: question.id, selected: picks.map(pick => pick.label) })
        } else {
          const pick = await vscode.window.showQuickPick(items, {
            title: question.question,
            placeHolder: question.detail,
            ignoreFocusOut: true,
          })
          if (pick === undefined) throw new Error('user cancelled the question')
          answers.push({ id: question.id, selected: [pick.label] })
        }
        continue
      }
      const input = await vscode.window.showInputBox({
        prompt: question.question,
        ...(question.detail !== undefined ? { placeHolder: question.detail } : {}),
        ignoreFocusOut: true,
      })
      if (input === undefined) throw new Error('user cancelled the question')
      answers.push({ id: question.id, selected: [], custom: input })
    }
    return { answer: { answers } }
  }
}
