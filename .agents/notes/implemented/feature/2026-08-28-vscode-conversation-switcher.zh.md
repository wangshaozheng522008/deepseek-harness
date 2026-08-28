# Agent Note: VS Code 为每个会话保留独立窗口

Status: implemented

[English](2026-08-28-vscode-conversation-switcher.md) | 中文

## Problem

VS Code 侧边栏只维护一个全局消息数组，并在新建或恢复会话时清空。持久会话只能通过 QuickPick 访问，聊天界面没有可见的切换、新建或删除控件；切换还会丢弃前一个对话的渲染状态。

## Decision

扩展宿主维护以 runtime session id 为键的 conversation map。每个条目独立保留已渲染消息、最近活动时间、persistence 发现状态和历史 hydration 状态。Webview 接收排序后的会话摘要，并渲染紧凑的选择器、新建和删除控件；选择会话时只渲染该条目的消息数组。持久对话通过 `session/history` 加载一次已验证历史，后续切换复用宿主缓存。活动 ID 还会写入 VS Code workspace state；每次 Webview `ready` 时依次优先恢复仍活动的 ID、记忆的 ID，最后才选择最新可用会话。

当前 manager 只持有一个活动 session-tree subscription，因此轮次运行时锁定切换、新建和删除。这可以避免放弃活动通知流并展示不完整对话。历史加载使用独立 busy 状态，同样锁定输入。

删除属于 VS Code 宿主操作，而非 SDK 协议方法。用户确认后，宿主先关闭 runtime 以消除活动 persistence writer，通过本地 persistence 索引解析精确会话目录，优先移入回收站并在不可用时回退到永久删除，然后移除缓存对话，激活最新剩余条目或创建空白对话。

## Verification

Webview jsdom 测试覆盖会话列表渲染、独立消息渲染、切换/新建/删除动作、运行态锁定、历史加载锁定和默认折叠的 Thinking 内容。纯选择测试覆盖活动、记忆、缺失和空启动状态。扩展 TypeScript 编译验证宿主状态与命令路由。修改后的完整扩展测试切片通过。

## Alternatives considered

**继续使用 QuickPick 恢复。** 这会让会话管理继续游离在聊天界面之外，也仍会丢失各窗口的临时渲染状态。

**允许在活动轮次中切换。** 当前 manager 会在激活新会话时关闭旧 subscription，因此后台输出可能丢失。支持并发运行窗口需要按会话持有 subscription 并路由状态，而不是只修改 UI。

**立即向 SDK 添加 `session/delete`。** 本次需求针对内置的本地 VS Code 部署。协议方法需要定义跨后端所有权和远程 runtime 语义；本地删除保持显式并记录该边界。

## Consequences

用户可以直接在侧边栏新建、切换和删除对话，返回某个会话时会恢复其独立窗口。对话标题优先使用第一条可见用户消息，否则回退到缩短的 session id。

只有 `dsh.sessionRoot` 下的本地 transcript 会被删除。自定义远程 runtime 的 persistence 不属于该宿主操作；在 manager 能够按会话持有 subscription 前，并发运行对话仍暂缓实现。