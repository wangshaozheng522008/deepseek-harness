# Agent Note: VS Code keeps one independent window per session

Status: implemented

English | [中文](2026-08-28-vscode-conversation-switcher.zh.md)

## Problem

The VS Code sidebar kept one global message array and cleared it whenever a session was created or restored. Persisted sessions were available only through a QuickPick, while the chat surface had no visible switch, create, or delete controls. Switching also discarded the rendered state of the previous conversation.

## Decision

The extension host owns a conversation map keyed by runtime session id. Each entry retains rendered messages, last activity, persistence discovery, and history hydration state. The Webview receives an ordered session summary list and renders a compact selector with create and delete controls; selecting a session renders only that entry's message array. A persisted conversation loads validated history once through `session/history`, while later switches reuse its host cache. The active id is also written to VS Code workspace state; each Webview `ready` edge restores the live active id, then the remembered id, then the newest available session in that order.

The current manager owns one active session-tree subscription, so switching, creating, and deleting are locked while a turn is running. This prevents abandoning a live notification stream and presenting an incomplete conversation. History loading has a separate busy state that also locks input.

Deletion is a VS Code host operation rather than an SDK protocol method. After confirmation, the host closes the runtime to eliminate live persistence writers, resolves the exact session directory through the local persistence index, attempts a trash delete with permanent-delete fallback, removes the cached conversation, and activates the newest remaining entry or creates a blank conversation.

## Verification

Webview jsdom tests cover session list rendering, independent message rendering, switch/create/delete actions, running-state locks, history-loading locks, and collapsed-by-default Thinking content. Pure selection tests cover live, remembered, missing, and empty startup states. Extension TypeScript compilation validates the host state and command routes. The complete extension test slice passes after the change.

## Alternatives considered

**Keep using QuickPick for restore.** This leaves session management outside the chat and still loses each window's transient rendered state.

**Allow switching during active turns.** The current manager closes its previous subscription on activation, so background output could be lost. Supporting concurrent running windows requires per-session subscriptions and status routing rather than a UI-only change.

**Add `session/delete` to the SDK immediately.** The requested behavior targets the bundled local VS Code deployment. A protocol method needs backend-wide ownership and remote-runtime semantics; local deletion remains explicit and documents that boundary.

## Consequences

Users can create, switch, and delete conversations directly in the sidebar, and returning to a session restores its independent window. Conversation titles use the first visible user message and otherwise fall back to a shortened session id.

Only local transcripts under `dsh.sessionRoot` are deleted. Custom remote runtime persistence is outside this host operation, and concurrent running conversations remain deferred until the manager owns subscriptions per session.