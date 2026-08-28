# Agent Note: VS Code shows per-conversation usage metrics

Status: implemented

English | [中文](2026-08-28-vscode-conversation-usage-metrics.zh.md)

## Problem

The VS Code sidebar placed model controls above the conversation and exposed no context, turn-token, or prompt-cache information. Moving between conversations also requires metrics to follow the selected session rather than remain global UI state.

## Decision

The extension folds durable and live session events into one usage tracker per active conversation. `request/context` supplies the advertised context window. A usage chunk or finalized assistant message supplies prompt pressure as uncached input plus cache reads and writes. Current-turn input adds those prompt buckets across every step, current-turn output remains a separate provider bucket, and cache hit rate divides cache reads by all prompt buckets. A later sample for the same turn and step replaces its earlier value so stream and finalized records cannot double count.

The most recent prompt pressure and route capacity remain visible when a new turn starts; only turn input, turn output, and cache rate reset until the provider reports the new request. Conversation state caches the resulting snapshot, so switching sessions swaps metrics with messages. Unknown provider values render as `--` rather than inferred zeroes.

Reasoning messages also carry a cached lifecycle value. `turn/start` creates the collapsed block in `thinking` state, CSS animates one through six trailing dots without a timer, and `turn/end` updates the same message to `completed` with the visible label `Thinking 已完成`. History replay follows the same events, so completed turns remain completed after a session switch or reload. The animation respects reduced-motion preferences.

The previous top settings row becomes a compact three-column metrics row, with current-turn input and output shown side by side. The composer becomes one rounded surface: workspace context sits above the prompt, while the plugin plus button, combined model/reasoning menu, and one circular send/stop action form its bottom toolbar. Reasoning choices are `Off`, `Low`, `Medium`, and `Max`; `Off` disables Thinking, while choosing an effort enables Thinking and updates that effort through one typed Webview message. The action button changes role in place during a running turn, and Enter never maps to stop.

The combined reasoning choice maps to an adapter-valid pair rather than two independent settings. `Off` writes `reasoningEffort: off` before disabling Thinking; an enabled effort enables Thinking before writing that effort. The UI's `Medium` label persists and emits the adapter's `high` value. Runtime config generation defensively normalizes persisted combinations as well: legacy `medium` becomes `high`, disabled Thinking always emits effort `off`, and enabled Thinking with stale effort `off` falls back to `max`. This repairs configurations written by older extension builds before the JSON-RPC runtime boots.

## Verification

Pure tracker tests cover the formulas, same-step replacement, and cross-turn pressure retention. Reasoning-setting tests cover every combined mode and both stale persisted combinations. Webview tests cover compact formatting, percentage rendering, reasoning lifecycle labels, the combined reasoning menu, and the send-to-stop button transition. The extension TypeScript build and complete focused test suite pass.

## Alternatives considered

**Estimate tokens in the Webview.** Local text-length estimates cannot represent provider tokenization or cache accounting, so the display uses durable provider usage only.

**Show cumulative session usage as the turn figure.** That answers a different question and makes each response harder to assess. The tracker resets only turn buckets while preserving the latest context sample.

**Expose the token-meter projection through a new SDK method.** The existing session event protocol already carries the exact source records. A small client-side fold avoids widening the SDK for a presentation-specific view while following token-meter's replacement and pressure formulas.

## Consequences

The figures are provider accounting, not local token estimates. Context occupancy represents the newest completed usage sample and therefore updates when the provider reports usage rather than growing during streaming. Current-turn consumption includes repeated prompt input from every tool-call step because those tokens were actually consumed.