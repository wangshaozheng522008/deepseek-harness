# Agent Note: SDK 宿主通过运行时恢复和停止会话

Status: implemented

[English](2026-08-28-sdk-session-control.md) | 中文

## Problem

SDK 宿主可以将提示词入队并观察后续通知，却无法读取持久 transcript 或停止正在运行的轮次。复用持久 ID 时会尝试新建会话而非恢复存储会话，而各宿主自行扫描磁盘还会重复后端布局与编码规则。

## Decision

SDK 协议在初始化、提示词和关闭之外提供 `session/history`、`session/cancel` 与 `loader/list`。历史读取从活动会话或 `SessionPersistence.inspect()` 返回完整、已验证的逻辑事件日志，且绝不恢复冷 agent。取消面向一个活动的 SDK 自有会话，调用 `Agent.cancel({ kind: 'user' }, { keepInbox: true })`，并在停止信号被接受后返回。

JSON-RPC server 在首次物化 SDK 会话 ID 前检查 persistence。已存储且 cwd 与初始化工作区一致的 ID 使用 `AgentRegistry.resume()` 和当前 SDK 模型路由；属于另一 cwd 的已存储 ID 会被拒绝。新 ID 使用 `AgentRegistry.create()`。

TypeScript 与 Python 底层客户端提供具名的历史、取消和 Loader 列表方法，并验证响应。VS Code 宿主在投递提示词前订阅，从历史重建持久的用户与助手文本，并提供当前轮次 Stop，而不终止运行时或丢弃已排队输入。

## Verification

SDK server 测试覆盖不激活 agent 的冷历史读取、持久恢复、工作区归属与保留队列的取消。TypeScript 与 Python 客户端测试通过仅实现协议的运行时覆盖三种具名请求。VS Code jsdom 测试覆盖流式助手创建、清屏后的 ID 复用以及 running/Stop/idle 转换。

## Alternatives considered

**在每个宿主中解析 JSONL 与 Zstandard 文件。** 这会重复后端发现、路径编码、恢复、格式拒绝和逻辑记录解码，并排除非 JSONL persistence provider。

**通过终止运行时进程停止轮次。** 进程拆除会丢弃所有活动会话，并绕过 agent 的协作式取消与 persistence 完全停稳路径。

**为 SDK 消费方挂载完整 Web Host API。** 该 API 还包含工作区、设置、附件、projection 与浏览器生命周期职责。SDK 方法保持为狭窄的进程宿主控制面；更丰富的产品宿主可以独立组合 Web Host API。

## Consequences

进程外宿主无需了解 persistence 产物或替换运行时，就能恢复可见历史并停止工作。持久恢复让模型可见历史和活动 agent 保持同一身份。

历史返回完整事件列表，取消面向会话而非单条提示词；SDK 协议不提供会话关闭、删除、重命名、fork、附件或历史分页方法。