import { describe, expect, it } from 'vitest'
import { normalizeReasoningSettings, settingsForReasoningMode } from '../src/reasoningSettings'

describe('reasoning settings', () => {
  it('repairs a stale disabled Thinking configuration to effort off', () => {
    expect(normalizeReasoningSettings('disabled', 'max')).toEqual({
      thinking: 'disabled',
      reasoningEffort: 'off',
    })
  })

  it('repairs enabled Thinking with stale effort off to the default effort', () => {
    expect(normalizeReasoningSettings('enabled', 'off')).toEqual({
      thinking: 'enabled',
      reasoningEffort: 'max',
    })
  })

  it('repairs the legacy medium setting to the adapter high effort', () => {
    expect(normalizeReasoningSettings('enabled', 'medium')).toEqual({
      thinking: 'enabled',
      reasoningEffort: 'high',
    })
  })

  it('maps every combined composer mode to an adapter-valid pair', () => {
    expect(settingsForReasoningMode('off')).toEqual({ thinking: 'disabled', reasoningEffort: 'off' })
    expect(settingsForReasoningMode('low')).toEqual({ thinking: 'enabled', reasoningEffort: 'low' })
    expect(settingsForReasoningMode('medium')).toEqual({ thinking: 'enabled', reasoningEffort: 'high' })
    expect(settingsForReasoningMode('max')).toEqual({ thinking: 'enabled', reasoningEffort: 'max' })
  })
})
