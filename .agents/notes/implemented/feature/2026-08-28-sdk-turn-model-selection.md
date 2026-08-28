# Agent Note: SDK prompts select one model per turn

Status: implemented

English | [中文](2026-08-28-sdk-turn-model-selection.zh.md)

## Problem

The SDK initialized one process-wide model, so product hosts could not switch models between turns without restarting the runtime. Mutating the existing agent model-selection reference from a picker was insufficient because an agent turn can contain multiple model steps after tool calls; a mid-turn mutation could split one turn across models.

## Decision

`session/prompt` accepts an optional `model`. TypeScript and Python clients expose it on both low-level prompt calls and high-level run calls. The model is a property of the queued user message's future turn, not an immediate mutation of the active request.

The JSON-RPC server stores each accepted message id with its model snapshot. An agent-scoped `agent/inbox/claimed` listener applies that snapshot before system-prompt assembly begins, and `installModelSelection()` keeps it for every later step in the turn. A separately queued prompt cannot change the active selection until its own message is claimed for the next turn. Discarded inbox messages remove their pending snapshots.

The VS Code host reads `dsh.model` when Send is invoked and attaches that value to the prompt. Changing the picker during generation therefore affects the next send only; reasoning configuration retains its session-level restart behavior.

## Verification

The SDK server integration test blocks a first request, injects another step into the same turn, and queues a second prompt with another model. Its real adapter request sequence must be `model-a`, `model-a`, then `model-b`. TypeScript and Python client tests verify wire propagation of the optional model.

## Alternatives considered

**Restart the runtime on picker changes.** This tears down every live session and makes a UI choice much broader than one turn.

**Mutate the shared selection immediately.** A picker change during tool execution could alter a later step in the already-running turn.

**Store only one next-model field per session.** Multiple queued prompts with different selections would overwrite each other, so the snapshot is keyed by durable message identity.

## Consequences

One turn is model-atomic across all of its steps, while consecutive turns in one session may use different models. Existing callers that omit `model` continue to use the initialized default. Provider selection remains process-wide; this protocol addition switches model ids only.