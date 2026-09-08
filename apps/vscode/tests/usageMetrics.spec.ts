import { describe, expect, it } from 'vitest'
import { UsageMetricsTracker } from '../src/usageMetrics'

const event = (type: string, data: Record<string, unknown>): Record<string, unknown> => ({ type, data })

describe('UsageMetricsTracker', () => {
  it('derives exact context, turn, and cache metrics', () => {
    const tracker = new UsageMetricsTracker()
    tracker.apply(event('request/context', { contextWindow: 128_000 }))
    tracker.apply(event('turn/start', { turn: 3 }))

    expect(tracker.apply(event('assistant/chunk', {
      turn: 3,
      step: 1,
      chunk: { type: 'usage', usage: { inputTokens: 2_000, outputTokens: 500, cacheReadTokens: 6_000, cacheWriteTokens: 0 } },
    }))).toEqual({
      contextTokens: 8_000,
      contextWindow: 128_000,
      sessionInputTokens: 8_000,
      sessionOutputTokens: 500,
      cacheHitRate: 0.75,
    })
  })

  it('replaces repeated usage for the same step instead of double counting', () => {
    const tracker = new UsageMetricsTracker()
    tracker.apply(event('turn/start', { turn: 1 }))
    tracker.apply(event('assistant/chunk', {
      turn: 1,
      step: 1,
      chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 20 } },
    }))

    expect(tracker.apply(event('assistant/message', {
      turn: 1,
      step: 1,
      usage: { inputTokens: 100, outputTokens: 30 },
    }))).toEqual({ contextTokens: 100, sessionInputTokens: 100, sessionOutputTokens: 30, cacheHitRate: 0 })
  })

  it('keeps capacity and accumulates token values across the session', () => {
    const tracker = new UsageMetricsTracker()
    tracker.apply(event('request/context', { contextWindow: 64_000 }))
    tracker.apply(event('assistant/message', {
      turn: 1,
      step: 1,
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 300 },
    }))
    tracker.apply(event('turn/start', { turn: 2 }))

    expect(tracker.apply(event('assistant/message', {
      turn: 2,
      step: 1,
      usage: { inputTokens: 200, outputTokens: 30, cacheReadTokens: 600 },
    }))).toEqual({
      contextTokens: 800,
      contextWindow: 64_000,
      sessionInputTokens: 1_200,
      sessionOutputTokens: 50,
      cacheHitRate: 0.75,
    })
  })
})
