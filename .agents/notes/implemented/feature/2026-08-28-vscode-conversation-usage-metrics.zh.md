# Agent Note: VS Code 显示每对话用量指标

Status: implemented

[English](2026-08-28-vscode-conversation-usage-metrics.md) | 中文

## Problem

VS Code 侧边栏原本把模型控件放在对话上方，并且不显示上下文、本轮 token 或 prompt 缓存信息。切换对话时，指标还必须随所选 session 切换，不能成为全局 UI 状态。

## Decision

扩展将持久历史和实时 session 事件折叠到当前对话的同一个 usage tracker 中。`request/context` 提供模型声明的上下文窗口；usage chunk 或最终 assistant message 提供 prompt 压力，即未缓存输入、cache read 和 cache write 之和。本轮输入累计每个 step 的这些 prompt bucket，本轮输出保持为独立的 provider bucket，缓存命中率则用 cache read 除以全部 prompt bucket。同一 turn 和 step 的后续样本替换先前值，避免流式记录与最终记录重复计数。

新轮次开始时继续显示最近一次 prompt 压力和 route 容量；只有本轮输入、本轮输出和缓存命中率会清零，直到 provider 上报新请求。Conversation state 缓存生成的快照，因此切换 session 时指标会与消息一起切换。Provider 未提供的值显示为 `--`，而不是推测成零。

Reasoning 消息还携带可缓存的生命周期值。`turn/start` 以 `thinking` 状态创建默认折叠块，CSS 在不使用计时器的情况下循环显示一到六个尾随点，`turn/end` 则把同一条消息更新为 `completed`，可见标签为 `Thinking 已完成`。历史回放经过相同事件，因此切换 session 或重载后，已结束轮次仍保持完成状态。动画会遵循系统的“减少动态效果”偏好。

原顶部设置栏改为紧凑的三列指标栏，本轮输入与输出并排显示。输入区改为一体化圆角容器：工作区上下文位于输入框上方，插件加号、合并的模型/推理菜单和一个圆形发送/停止按钮组成底部工具栏。推理选项为 `Off`、`Low`、`Medium` 和 `Max`；`Off` 关闭 Thinking，选择强度则通过一条类型化 Webview 消息同时开启 Thinking 并更新强度。任务运行时操作按钮原位切换角色，Enter 不会映射为停止。

合并后的推理选项会映射为适配器可接受的设置组合，而不是两个互相独立的值。`Off` 会先写入 `reasoningEffort: off`，再关闭 Thinking；启用强度时则先开启 Thinking，再写入对应强度。界面上的 `Medium` 会持久化并输出为适配器的 `high`。Runtime 配置生成还会防御性规范化持久设置：遗留的 `medium` 转换为 `high`，Thinking 关闭时始终输出强度 `off`，Thinking 开启但遗留强度为 `off` 时回退到 `max`。这会在 JSON-RPC runtime 启动前修复旧版扩展写入的配置。

## Verification

纯 tracker 测试覆盖公式、同 step 替换和跨轮次压力保留。推理设置测试覆盖全部合并模式和两种遗留持久组合。Webview 测试覆盖紧凑数字格式、百分比渲染、reasoning 生命周期标签、合并推理菜单，以及发送到停止按钮的状态切换。扩展 TypeScript 构建和完整聚焦测试套件通过。

## Alternatives considered

**在 Webview 中估算 token。** 本地文本长度估算无法表示 provider 的 tokenizer 与缓存计量，因此界面只使用持久的 provider usage。

**把 session 累计用量显示为本轮数值。** 这回答的是另一个问题，也让单次回复更难评估。Tracker 只重置本轮 bucket，同时保留最近的上下文样本。

**通过新的 SDK 方法暴露 token-meter projection。** 现有 session event 协议已经携带精确源记录。小型客户端 fold 无需为展示专用视图扩展 SDK，并且沿用 token-meter 的替换与压力公式。

## Consequences

这些数值来自 provider 计量，不是本地 token 估算。上下文占用表示最近一个已完成 usage 样本，因此在 provider 报告 usage 时更新，而不会随流式输出持续增长。本轮消耗包含每个工具调用 step 重复发送的 prompt 输入，因为这些 token 确实被消耗。