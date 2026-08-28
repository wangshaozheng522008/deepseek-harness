import { describe, expect, it } from 'vitest'
import { buildPluginStatuses, parseConfiguredPluginIds } from '../src/pluginInventory'

describe('plugin inventory', () => {
  it('reads unique top-level ids from Cordis YAML', () => {
    expect(parseConfiguredPluginIds(`
- id: active-plugin
  name: '@deepseek-ai/active'
- id: "disabled-plugin" # candidate
- id: active-plugin
`)).toEqual(['active-plugin', 'disabled-plugin'])
  })

  it('normalizes include ids and marks missing candidates disabled', () => {
    expect(buildPluginStatuses(
      ['include', 'include:active-plugin', 'runtime-only'],
      ['active-plugin', 'disabled-plugin'],
    )).toEqual([
      { id: 'active-plugin', enabled: true },
      { id: 'runtime-only', enabled: true },
      { id: 'disabled-plugin', enabled: false },
    ])
  })
})
