# Agent Note：SDK 提示词按 turn 选择单一模型

状态：已实现

[English](2026-08-28-sdk-turn-model-selection.md) | 中文

## 问题

SDK 过去只在初始化时设置一个进程级模型，因此产品宿主无法在不重启 runtime 的情况下按 turn 切换模型。直接从选择器修改现有 agent 模型引用也不够，因为一个 turn 在工具调用后可能包含多个模型 step；turn 运行期间的修改会让同一 turn 跨模型执行。

## 决策

`session/prompt` 接受可选的 `model`。TypeScript 与 Python 客户端都在底层 prompt 调用和高层 run 调用中暴露该参数。模型属于已排队用户消息未来创建的 turn，而不是对当前活动请求的即时修改。

JSON-RPC server 按已接收消息 ID 保存模型快照。agent-scoped `agent/inbox/claimed` 监听器会在 system prompt assembly 开始前应用该快照，`installModelSelection()` 随后让 turn 内所有后续 step 保持同一模型。另一条已排队 prompt 只有在自己的消息被下一 turn claim 时才能改变选择。被丢弃的 inbox 消息会同时移除其待用快照。

VS Code 宿主在调用发送时读取 `dsh.model` 并把该值附加到 prompt。因此生成期间修改选择器只影响下一次发送；推理配置仍保留 session 级重启语义。

## 验证

SDK server 集成测试会阻塞第一次请求，向同一 turn 注入另一个 step，再用不同模型排队第二条 prompt。真实适配器请求序列必须是 `model-a`、`model-a`、`model-b`。TypeScript 与 Python 客户端测试验证可选模型的协议透传。

## 考虑过的替代方案

**选择器变化时重启 runtime。** 这会关闭所有活动 session，使一次 UI 选择产生远超单 turn 的影响。

**立即修改共享选择引用。** 工具执行期间改变选择器可能会影响已运行 turn 的后续 step。

**每个 session 只保存一个 next-model 字段。** 多条使用不同选择的排队 prompt 会相互覆盖，因此快照必须按持久消息身份保存。

## 结果

一个 turn 的所有 step 在模型上保持原子不变，而同一 session 的连续 turn 可以使用不同模型。未提供 `model` 的现有调用方继续使用初始化默认值。provider 选择仍为进程级；本协议扩展只切换模型 ID。