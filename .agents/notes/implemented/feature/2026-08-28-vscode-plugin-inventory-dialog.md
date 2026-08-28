# Agent Note: VS Code presents plugin status in a runtime inventory dialog

Status: implemented

English | [中文](2026-08-28-vscode-plugin-inventory-dialog.zh.md)

## Problem

The VS Code **Plugins** action appended a long system message containing only active Loader entry ids. It interrupted conversation history, provided no disabled state, and made a runtime capability inventory hard to scan.

## Decision

The extension compares two explicit sources. `loader/list` supplies the active Loader tree, with the deployment's `include:` group prefix normalized away. The selected Cordis YAML supplies declared candidate ids in source order. Their union becomes the dialog inventory: active entries are enabled and green; declared entries absent from the active tree are disabled and gray. Enabled and disabled groups show independent counts and empty states.

The Webview renders an accessible modal dialog with a close button, backdrop dismissal, and Escape dismissal. Opening the dialog does not mutate the active conversation's message history.

For the bundled runtime, the extension reads its generated Cordis configuration. For a custom runtime, it resolves `dsh.cordisConfig` relative to the workspace when necessary. When no readable custom composition is configured, the inventory is marked incomplete and reports only active entries rather than guessing from dependency packages.

## Verification

Unit tests cover YAML id extraction, duplicate removal, `include:` normalization, active-only entries, and configured-but-inactive entries. Webview jsdom tests cover enabled and disabled groups, status counts, semantic color classes, incomplete-inventory disclosure, and closing the dialog. The complete extension TypeScript build and test slice pass.

## Alternatives considered

**Treat every package in the runtime closure as an available plugin.** Many packages are libraries, service contracts, or transitive dependencies rather than Loader entries, so this would create a misleading disabled list.

**Return only `loader/list` and label everything enabled.** This cannot expose configured entries that failed to activate and does not satisfy the disabled state.

**Add a repository-wide plugin catalog to the SDK protocol.** Availability depends on the selected deployment composition. The current host can compare its composition with live Loader state without expanding the protocol.

## Consequences

Plugin status is visible without polluting chat history, and failed or inactive configured entries remain discoverable. The green and gray states describe Loader activation, not whether every package-level service mounted internally by a composite plugin is active.

Custom runtimes that do not provide a readable composition can show only enabled entries and explicitly disclose that limitation.