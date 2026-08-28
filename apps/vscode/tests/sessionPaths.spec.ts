import { describe, expect, it } from 'vitest'
import { sessionIdFromTranscriptPath } from '../src/sessionPaths'

describe('sessionIdFromTranscriptPath', () => {
  it('recognizes raw and compressed transcripts', () => {
    expect(sessionIdFromTranscriptPath('--workspace--/session-1/session.jsonl')).toBe('session-1')
    expect(sessionIdFromTranscriptPath('--workspace--/session-2/session.jsonl.zstd')).toBe('session-2')
  })

  it('decodes escaped UTF-16 path segments', () => {
    expect(sessionIdFromTranscriptPath('--workspace--/a~002Fb~007Ec/session.jsonl.zstd')).toBe('a/b~c')
  })

  it('rejects unrelated or malformed paths', () => {
    expect(sessionIdFromTranscriptPath('session-1/session.jsonl')).toBeUndefined()
    expect(sessionIdFromTranscriptPath('--workspace--/session-1/other.jsonl')).toBeUndefined()
    expect(sessionIdFromTranscriptPath('--workspace--/bad~0/session.jsonl')).toBeUndefined()
  })
})
