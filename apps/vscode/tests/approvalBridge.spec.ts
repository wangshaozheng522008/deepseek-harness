import { describe, expect, it, vi } from 'vitest'

const { showQuickPick, showInputBox } = vi.hoisted(() => ({
  showQuickPick: vi.fn(),
  showInputBox: vi.fn(),
}))
vi.mock('vscode', () => ({ window: { showQuickPick, showInputBox } }))

import { ApprovalBridge } from '../src/approvalBridge'

describe('ApprovalBridge user questions', () => {
  it('waits for and returns an answer submitted from the chat view', async () => {
    const onMessage = vi.fn()
    const onQuestionResolved = vi.fn()
    const bridge = new ApprovalBridge(onMessage, vi.fn(), onQuestionResolved)

    const resultPromise = bridge.handleUserQuestion({
      questions: [{
        id: 'cache-kind',
        question: 'Which cache is affected?',
        detail: 'Choose the closest match',
        options: [{ label: 'Application cache' }, { label: 'CDN cache' }],
      }],
    })
    await Promise.resolve()

    const message = onMessage.mock.calls[0]?.[0]
    expect(message).toMatchObject({
      role: 'assistant',
      userQuestion: {
        questionId: 'cache-kind',
        question: 'Which cache is affected?',
        detail: 'Choose the closest match',
        multiSelect: false,
      },
    })
    expect(showQuickPick).not.toHaveBeenCalled()
    expect(showInputBox).not.toHaveBeenCalled()

    const questionId = message.userQuestion.id as string
    bridge.resolveUserQuestion(questionId, { selected: ['Application cache'] })

    await expect(resultPromise).resolves.toEqual({
      answer: {
        answers: [{ id: 'cache-kind', selected: ['Application cache'] }],
      },
    })
    expect(onQuestionResolved).toHaveBeenCalledWith(
      questionId,
      { selected: ['Application cache'] },
    )
  })
})
