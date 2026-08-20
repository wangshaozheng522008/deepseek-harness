/**
 * List and restore persisted sessions from the workspace's session root.
 * The dsh session-persistence-jsonl backend stores each session under
 * `<root>/<cwd>/<id>/session.jsonl.zstd`; this module reads the directory and
 * surfaces session ids in a QuickPick. Restoring sets the id on the
 * {@link HarnessManager}; the server lazy-loads the log on the next prompt.
 * @module dsh-vscode/sessionStore
 */

import * as path from 'node:path'
import * as vscode from 'vscode'
import { glob } from 'node:fs/promises'

interface SessionEntry {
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
    for await (const entry of glob('*/', { cwd: root })) {
      const dir = path.join(root, entry.replace(/\/$/, ''))
      try {
        const stat = await vscode.workspace.fs.stat(vscode.Uri.file(dir))
        entries.push({ id: path.basename(dir), dir, mtime: stat.mtime })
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
