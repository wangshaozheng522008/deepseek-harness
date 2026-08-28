/**
 * List and restore persisted sessions from the workspace's session root.
 * The dsh session-persistence-jsonl backend stores each session under
 * `<root>/<cwd>/<id>/session.jsonl.zstd`; this module reads the directory and
 * surfaces session ids in a QuickPick. The host reads history for display,
 * while the server resumes the persisted agent on its next prompt.
 * @module dsh-vscode/sessionStore
 */

import * as path from 'node:path'
import * as vscode from 'vscode'
import { glob } from 'node:fs/promises'
import { sessionIdFromTranscriptPath } from './sessionPaths'

export interface SessionEntry {
  /** The session id (directory name). */
  id: string
  /** Absolute path to the session directory. */
  dir: string
  /** Modification time, for ordering. */
  mtime: number
}

/**
 * Resolve the session root directory: a workspace-relative path under the
 * first workspace folder, or an absolute path as-is.
 * @returns the absolute directory path, or undefined when no workspace is open.
 */
export function resolveSessionRoot(): string | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0]
  if (folder === undefined) return undefined
  const configRoot = vscode.workspace.getConfiguration('dsh').get<string>('sessionRoot') ?? '.dsh-sessions'
  return path.isAbsolute(configRoot) ? configRoot : path.join(folder.uri.fsPath, configRoot)
}

/**
 * List persisted session ids under the configured session root, newest first.
 * Silent on missing directory (returns an empty array).
 * @returns session entries with id and modification time.
 */
export async function listSessions(): Promise<SessionEntry[]> {
  const root = resolveSessionRoot()
  if (root === undefined) return []
  const entries: SessionEntry[] = []
  try {
    for await (const entry of glob(['*/*/session.jsonl', '*/*/session.jsonl.zstd'], { cwd: root })) {
      const dir = path.dirname(path.join(root, entry))
      const id = sessionIdFromTranscriptPath(entry)
      if (id === undefined) continue
      try {
        const stat = await vscode.workspace.fs.stat(vscode.Uri.file(path.join(root, entry)))
        entries.push({ id, dir, mtime: stat.mtime })
      } catch {
        // Skip unreadable entries.
      }
    }
  } catch {
    return []
  }
  entries.sort((a, b) => b.mtime - a.mtime)
  return entries
}

/**
 * Delete one persisted session directory resolved from the backend index.
 * @param sessionId - exact decoded session identity to delete.
 * @returns true when a matching persisted session was removed.
 */
export async function deleteSession(sessionId: string): Promise<boolean> {
  const session = (await listSessions()).find(entry => entry.id === sessionId)
  if (session === undefined) return false
  const uri = vscode.Uri.file(session.dir)
  try {
    await vscode.workspace.fs.delete(uri, { recursive: true, useTrash: true })
  } catch {
    await vscode.workspace.fs.delete(uri, { recursive: true })
  }
  return true
}

/**
 * Show a QuickPick of persisted sessions and return the chosen id.
 * @returns the selected session id, or undefined on dismissal.
 */
export async function pickSession(): Promise<string | undefined> {
  const sessions = await listSessions()
  if (sessions.length === 0) {
    void vscode.window.showInformationMessage('No persisted sessions found.')
    return undefined
  }
  const items = sessions.map(session => ({
    label: session.id,
    description: new Date(session.mtime).toLocaleString(),
    session,
  }))
  const picked = await vscode.window.showQuickPick(items, {
    title: 'Restore Session',
    placeHolder: 'Select a session to restore',
  })
  return picked?.session.id
}
