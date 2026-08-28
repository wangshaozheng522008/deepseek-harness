import type { PluginStatus } from './types'

/**
 * Read top-level Loader entry ids from a Cordis YAML composition.
 * @param source - Cordis YAML source text.
 * @returns unique declared entry ids in file order.
 */
export function parseConfiguredPluginIds(source: string): string[] {
  const ids: string[] = []
  const seen = new Set<string>()
  for (const match of source.matchAll(/^\s*-\s+id:\s*['"]?([^\s#'"]+)['"]?\s*(?:#.*)?$/gmu)) {
    const id = match[1]
    if (id !== undefined && !seen.has(id)) {
      seen.add(id)
      ids.push(id)
    }
  }
  return ids
}

/**
 * Merge configured candidates with active Loader entries.
 * @param activeEntryIds - live ids returned by `loader/list`.
 * @param configuredIds - ids declared by the selected Cordis composition.
 * @returns enabled entries first, followed by disabled entries, preserving source order.
 */
export function buildPluginStatuses(activeEntryIds: string[], configuredIds: string[]): PluginStatus[] {
  const activeIds = activeEntryIds
    .filter(id => id !== 'include')
    .map(id => id.startsWith('include:') ? id.slice('include:'.length) : id)
  const active = new Set(activeIds)
  const ordered = [...configuredIds, ...activeIds.filter(id => !configuredIds.includes(id))]
  const unique = [...new Set(ordered)]
  return unique
    .map(id => ({ id, enabled: active.has(id) }))
    .sort((left, right) => Number(right.enabled) - Number(left.enabled))
}
