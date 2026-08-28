/**
 * Choose the conversation shown when the sidebar opens.
 * @param activeSessionId - currently active runtime session, when the extension stayed alive.
 * @param rememberedSessionId - workspace-persisted last active session.
 * @param orderedSessionIds - available sessions ordered newest first.
 * @returns the preferred available session, or undefined when none exist.
 */
export function chooseInitialSessionId(
  activeSessionId: string | undefined,
  rememberedSessionId: string | undefined,
  orderedSessionIds: string[],
): string | undefined {
  if (activeSessionId !== undefined && orderedSessionIds.includes(activeSessionId)) return activeSessionId
  if (rememberedSessionId !== undefined && orderedSessionIds.includes(rememberedSessionId)) return rememberedSessionId
  return orderedSessionIds[0]
}
