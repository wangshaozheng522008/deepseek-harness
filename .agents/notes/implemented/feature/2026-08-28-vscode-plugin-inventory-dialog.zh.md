# Agent Note: VS Code 在 runtime inventory 弹窗中展示插件状态

Status: implemented

[English](2026-08-28-vscode-plugin-inventory-dialog.md) | 中文

## Problem

VS Code 的 **Plugins** 操作会追加一条很长的系统消息，其中只包含活动 Loader 条目 ID。它会打断对话历史，无法展示未启用状态，也不便于浏览 runtime 能力清单。

## Decision

扩展比较两个明确来源。`loader/list` 提供活动 Loader 树，并移除部署产生的 `include:` 分组前缀。所选 Cordis YAML 按源码顺序提供已声明候选 ID。二者并集形成弹窗清单：活动条目为已启用并显示绿色；已声明但不在活动树中的条目为未启用并显示灰色。已启用和未启用分组分别展示数量与空状态。

Webview 渲染可访问的模态弹窗，支持关闭按钮、点击遮罩和 Escape 关闭。打开弹窗不会修改活动对话的消息历史。

对于内置 runtime，扩展读取其生成的 Cordis 配置。对于自定义 runtime，必要时相对于工作区解析 `dsh.cordisConfig`。未配置可读取的自定义组合时，清单会标记为不完整且只报告活动条目，不从依赖包猜测候选插件。

## Verification

单元测试覆盖 YAML ID 提取、去重、`include:` 归一化、仅 runtime 活动条目和已配置但未活动条目。Webview jsdom 测试覆盖启用/未启用分组、状态计数、语义颜色 class、不完整清单提示和关闭弹窗。完整扩展 TypeScript 构建与测试切片通过。

## Alternatives considered

**把 runtime 闭包中的每个包都视为可用插件。** 很多包是库、服务契约或传递依赖，并非 Loader 条目，这会制造误导性的未启用列表。

**只返回 `loader/list` 并将所有条目标为已启用。** 这无法暴露配置中加载失败的条目，也不满足未启用状态。

**向 SDK 协议添加仓库级插件目录。** 可用性取决于所选部署组合。当前宿主可以比较自身组合与活动 Loader 状态，无需扩大协议。

## Consequences

插件状态不再污染聊天历史，加载失败或未活动的配置条目仍可发现。绿色和灰色描述 Loader 激活状态，不代表组合插件内部挂载的所有包级服务状态。

不提供可读组合的自定义 runtime 只能展示已启用条目，并会明确披露该限制。