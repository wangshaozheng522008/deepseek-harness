# Agent Note: SDK hosts restore and stop sessions through the runtime

Status: implemented

English | [中文](2026-08-28-sdk-session-control.zh.md)

## Problem

An SDK host could enqueue prompts and observe later notifications but could not read a persisted transcript or stop a running turn. Reusing a persisted id attempted fresh creation instead of restoring the stored session, while host-specific disk scanning duplicated backend layout and encoding rules.

## Decision

The SDK protocol exposes `session/history`, `session/cancel`, and `loader/list` beside initialization, prompt, and shutdown. History returns the complete validated logical event log from a live session or `SessionPersistence.inspect()` and never resumes a cold agent. Cancellation addresses one live SDK-owned session, calls `Agent.cancel({ kind: 'user' }, { keepInbox: true })`, and returns after the stop signal is accepted.

The JSON-RPC server checks persistence before first materialization of an SDK session id. A stored id with the initialized workspace cwd uses `AgentRegistry.resume()` with the current SDK model route; a stored id owned by another cwd is rejected. A new id uses `AgentRegistry.create()`.

TypeScript and Python low-level clients provide named history, cancellation, and loader-list methods and validate their responses. The VS Code host subscribes before prompt delivery, rebuilds persisted user and assistant text from history, and exposes current-turn Stop without terminating the runtime or discarding queued input.

## Verification

SDK server tests cover cold history without agent activation, persisted resume, workspace ownership, and queue-preserving cancellation. TypeScript and Python client tests cover all three named requests against protocol-only runtimes. VS Code jsdom tests cover streaming assistant creation, clear-state reuse, and running/Stop/idle transitions.

## Alternatives considered

**Parse JSONL and Zstandard files in each host.** This duplicates backend discovery, path encoding, recovery, format refusal, and logical record decoding while excluding non-JSONL persistence providers.

**Terminate the runtime process to stop a turn.** Process teardown discards every live session and bypasses the agent's cooperative cancellation and persistence quiescence paths.

**Mount the complete Web Host API for SDK consumers.** That API includes workspace, settings, attachment, projection, and browser lifecycle concerns. The SDK methods remain a narrow process-host control plane; richer product hosts can compose the Web Host API independently.

## Consequences

Out-of-process hosts can restore visible history and stop work without knowing persistence artifacts or replacing the runtime. Persisted resume keeps model-visible history and the live agent under one identity.

History returns the complete event list, cancellation is session-wide rather than prompt-specific, and the SDK protocol has no session close, delete, rename, fork, attachment, or history pagination methods.