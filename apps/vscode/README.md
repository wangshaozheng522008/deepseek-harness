# DeepSeek Harness for VS Code

English | [中文](README.zh.md)

DeepSeek Harness is an intelligent coding assistant built into VS Code. Ask questions, analyze code, edit files, run commands, and complete complex development tasks directly from the editor sidebar without leaving your workspace.

## What You Can Do

- Understand the current project, locate problems, and get actionable solutions
- Edit code and run commands, with confirmation before sensitive operations
- Answer the model's clarifying questions directly inside the conversation
- Keep multiple independent conversations and switch, restore, or delete them
- Inspect reasoning, context usage, input/output tokens, and cache hit rate
- Read responses as rendered Markdown with headings, lists, tables, links, images, and code blocks
- Choose a model and reasoning level for each task, and stop work at any time
- Use built-in file, terminal, search, planning, todo, and subtask capabilities

## Quick Start

1. Open the Command Palette (`Ctrl+Shift+P`).
2. Run **DeepSeek Harness: Set API Key** to store your API key securely.
3. Run **DeepSeek Harness: New Session**, or click the whale icon in the Activity Bar.
4. Enter a request such as “Explain this project,” “Fix the current error,” or “Add tests for this feature.”

Your API key is kept in VS Code's secure credential storage and never appears in chat history. If the matching API key is already configured in your environment, the extension can use it directly.

## Conversations and Tasks

The conversation selector lists your existing sessions. Click **+** to start a new conversation, and use the delete button to remove the current one. The extension remembers your last open conversation and restores it when you return.

While a task is running, the send button becomes a stop button. Switching, creating, and deleting conversations is paused until the task stops, protecting work already in progress.

Reasoning starts collapsed; click **Thinking** to inspect it. The status row shows current context usage, cumulative input and output tokens for the session, and the session-wide cache hit rate.

## Models and Reasoning

Choose a model and one of four reasoning levels, `Off`, `Low`, `Medium`, or `Max`, from the bottom of the composer. A model change applies to your next message and never switches a task already in progress. Reasoning changes apply to conversations created afterward.

Click **+** at the lower-left of the composer to inspect available capabilities. Green entries are enabled, while gray entries are currently unavailable.

## Data and Safety

- VS Code secure storage manages your API key.
- Conversation history is stored locally in the current workspace by default.
- File changes, commands, and tool approvals operate in the context of your open workspace.
- Deleting a local conversation moves its records to the system trash so accidental deletions can be recovered.

DeepSeek Harness currently focuses on text conversations, code changes, reasoning visibility, and development tool collaboration. Additional advanced visual experiences are still being improved.