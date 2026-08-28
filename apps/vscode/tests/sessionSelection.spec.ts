import { describe, expect, it } from 'vitest'
import { chooseInitialSessionId } from '../src/sessionSelection'

describe('chooseInitialSessionId', () => {
  it('keeps the live active conversation when the view reopens', () => {
    expect(chooseInitialSessionId('active', 'remembered', ['remembered', 'active'])).toBe('active')
  })

  it('restores the remembered conversation after extension activation', () => {
    expect(chooseInitialSessionId(undefined, 'remembered', ['newest', 'remembered'])).toBe('remembered')
  })

  it('falls back to the newest available conversation', () => {
    expect(chooseInitialSessionId(undefined, 'missing', ['newest', 'older'])).toBe('newest')
    expect(chooseInitialSessionId(undefined, undefined, [])).toBeUndefined()
  })
})
