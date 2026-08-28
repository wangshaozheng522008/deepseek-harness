import * as path from 'node:path'

/**
 * Recover a session id from a persistence transcript path relative to its root.
 * @param transcriptPath - `<project>/<encoded-session>/session.jsonl[.zstd]`.
 * @returns the decoded session id, or undefined for another layout.
 */
export function sessionIdFromTranscriptPath(transcriptPath: string): string | undefined {
  const filename = path.basename(transcriptPath)
  if (filename !== 'session.jsonl' && filename !== 'session.jsonl.zstd') return undefined
  const sessionDir = path.dirname(transcriptPath)
  if (path.dirname(sessionDir) === '.') return undefined
  return decodeSessionId(path.basename(sessionDir))
}

function decodeSessionId(segment: string): string | undefined {
  let decoded = ''
  for (let index = 0; index < segment.length;) {
    if (segment[index] !== '~') {
      decoded += segment[index]
      index++
      continue
    }
    const escape = segment.slice(index + 1, index + 5)
    if (!/^[0-9A-F]{4}$/.test(escape)) return undefined
    decoded += String.fromCharCode(Number.parseInt(escape, 16))
    index += 5
  }
  return decoded === '' ? undefined : decoded
}
