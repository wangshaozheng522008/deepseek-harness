/**
 * Collect workspace context (active file, selection, workspace root) and
 * format it as an XML prefix appended to the user's prompt. Pure client-side;
 * no dsh-side changes required.
 * @module dsh-vscode/contextProvider
 */

import * as vscode from 'vscode'

/**
 * Build the workspace-context prefix for one outgoing prompt.
 *
 * Emits a `<workspace>` block containing the workspace root, the active
 * editor's file path, and the current selection text (when non-empty). The
 * prefix is stable XML so the model can parse it; an empty workspace yields a
 * root-only block.
 * @returns the XML prefix string, ending with a trailing newline.
 */
export function buildContextPrefix(): string {
  const folder = vscode.workspace.workspaceFolders?.[0]
  const editor = vscode.window.activeTextEditor
  const lines: string[] = ['<workspace>']
  if (folder !== undefined) {
    lines.push(`  <root>${folder.uri.fsPath}</root>`)
  }
  if (editor !== undefined) {
    lines.push(`  <active_file>${editor.document.uri.fsPath}</active_file>`)
    const selection = editor.selection
    if (!selection.isEmpty) {
      const text = editor.document.getText(selection)
      lines.push('  <selection>', text, '  </selection>')
    }
  }
  lines.push('</workspace>', '')
  return lines.join('\n')
}

/**
 * Collect the current context prefix and return it for preview in the UI.
 * @returns the same XML string as {@link buildContextPrefix}.
 */
export function collectContextPreview(): string {
  return buildContextPrefix()
}
