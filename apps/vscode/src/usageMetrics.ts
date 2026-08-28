/** Token telemetry rendered for one conversation. */
export interface UsageMetrics {
  /** Prompt tokens reported for the latest model request. */
  contextTokens?: number
  /** Advertised maximum combined context for the active model route. */
  contextWindow?: number
  /** Provider-reported uncached input plus cache reads and writes in the latest turn. */
  turnInputTokens: number
  /** Provider-reported output tokens in the latest turn. */
  turnOutputTokens: number
  /** Cache-read share of the latest turn's prompt tokens, from 0 to 1. */
  cacheHitRate?: number
}

interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

const readNonnegative = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

const readUsage = (value: unknown): TokenUsage | undefined => {
  if (typeof value !== 'object' || value === null) return undefined
  const record = value as Record<string, unknown>
  const inputTokens = readNonnegative(record.inputTokens)
  const outputTokens = readNonnegative(record.outputTokens)
  if (inputTokens === undefined || outputTokens === undefined) return undefined
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens: readNonnegative(record.cacheReadTokens) ?? 0,
    cacheWriteTokens: readNonnegative(record.cacheWriteTokens) ?? 0,
  }
}

/** Fold live or historical session events into status-bar token metrics. */
export class UsageMetricsTracker {
  private currentTurn: number | undefined
  private contextTokens: number | undefined
  private contextWindow: number | undefined
  private readonly stepUsage = new Map<string, TokenUsage>()

  /**
   * Apply one session event and return metrics when visible values may change.
   * @param event - raw validated session event.
   * @returns the newest metrics, or undefined for unrelated events.
   */
  apply(event: Record<string, unknown>): UsageMetrics | undefined {
    const type = event.type
    const data = typeof event.data === 'object' && event.data !== null
      ? event.data as Record<string, unknown>
      : undefined
    if (type === 'turn/start') {
      this.currentTurn = readNonnegative(data?.turn)
      this.stepUsage.clear()
      return this.view()
    }
    if (type === 'request/context') {
      this.contextWindow = readNonnegative(data?.contextWindow)
      return this.view()
    }
    if (type !== 'assistant/chunk' && type !== 'assistant/message') return undefined
    const turn = readNonnegative(data?.turn)
    const step = readNonnegative(data?.step)
    if (turn === undefined || step === undefined) return undefined
    let usage: TokenUsage | undefined
    if (type === 'assistant/chunk') {
      const chunk = typeof data?.chunk === 'object' && data.chunk !== null
        ? data.chunk as Record<string, unknown>
        : undefined
      if (chunk?.type === 'usage') usage = readUsage(chunk.usage)
    } else {
      usage = readUsage(data?.usage)
    }
    if (usage === undefined) return undefined
    this.contextTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
    if (this.currentTurn !== turn) {
      this.currentTurn = turn
      this.stepUsage.clear()
    }
    this.stepUsage.set(`${turn}/${step}`, usage)
    return this.view()
  }

  /** @returns the current immutable metrics snapshot. */
  view(): UsageMetrics {
    let inputTokens = 0
    let outputTokens = 0
    let cacheReadTokens = 0
    let cacheWriteTokens = 0
    for (const usage of this.stepUsage.values()) {
      inputTokens += usage.inputTokens
      outputTokens += usage.outputTokens
      cacheReadTokens += usage.cacheReadTokens
      cacheWriteTokens += usage.cacheWriteTokens
    }
    const promptTokens = inputTokens + cacheReadTokens + cacheWriteTokens
    return {
      ...(this.contextTokens === undefined ? {} : { contextTokens: this.contextTokens }),
      ...(this.contextWindow === undefined ? {} : { contextWindow: this.contextWindow }),
      turnInputTokens: promptTokens,
      turnOutputTokens: outputTokens,
      ...(promptTokens === 0 ? {} : { cacheHitRate: cacheReadTokens / promptTokens }),
    }
  }
}
