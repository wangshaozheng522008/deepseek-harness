/** Whether provider reasoning output is enabled. */
export type ThinkingSetting = 'enabled' | 'disabled'

/** DeepSeek reasoning effort accepted by the runtime adapter. */
export type ReasoningEffortSetting = 'off' | 'low' | 'high' | 'max'

/** Composer-facing effort labels plus the legacy persisted medium value. */
export type ReasoningMode = 'off' | 'low' | 'medium' | 'max'

/** Values readable from settings while legacy workspaces still contain medium. */
export type PersistedReasoningEffort = ReasoningEffortSetting | 'medium'

/** One adapter-valid pair of reasoning settings. */
export interface ReasoningSettings {
  thinking: ThinkingSetting
  reasoningEffort: ReasoningEffortSetting
}

/**
 * Normalize independently persisted settings into an adapter-valid pair.
 * @param thinking - configured Thinking switch.
 * @param reasoningEffort - configured reasoning effort.
 * @returns settings accepted by llm-deepseek.
 */
export function normalizeReasoningSettings(
  thinking: ThinkingSetting,
  reasoningEffort: PersistedReasoningEffort,
): ReasoningSettings {
  if (thinking === 'disabled') return { thinking, reasoningEffort: 'off' }
  return {
    thinking,
    reasoningEffort: reasoningEffort === 'off'
      ? 'max'
      : reasoningEffort === 'medium' ? 'high' : reasoningEffort,
  }
}

/**
 * Convert the combined composer choice into persisted adapter settings.
 * @param mode - selected composer reasoning mode.
 * @returns settings accepted by llm-deepseek.
 */
export function settingsForReasoningMode(mode: ReasoningMode): ReasoningSettings {
  return mode === 'off'
    ? { thinking: 'disabled', reasoningEffort: 'off' }
    : { thinking: 'enabled', reasoningEffort: mode === 'medium' ? 'high' : mode }
}
