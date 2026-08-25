# 协议、流式与可观测性改善设计

- 分类：工程改善 / 代理协议兼容性
- 日期：2026-08-25
- 状态：已确认设计，待确认实施范围

## 目标

提升本地 ICA 代理在 Claude Code 工具调用、多轮会话、流式请求、客户端断连和上游故障下的协议兼容性与资源安全性，同时保持 API key、请求头和请求体不进入日志。

本设计不改变代理的网络边界：服务继续仅绑定 `127.0.0.1`，上游仍使用 Chat Completions 协议，客户端继续通过 `/v1/responses` 与 `/v1/messages` 访问。

## 范围

本轮改善包含：

1. 将 Anthropic 工具历史转换为标准 Chat Completions `tool_calls` 与 `tool` 消息。
2. 为上游请求增加超时和客户端断连取消机制。
3. 抽取共享 SSE 解码层。
4. 映射上游流式 usage，并在上游未提供时不猜测 token 数。
5. 增加安全的请求生命周期日志。
6. 为以上行为补充单元和集成回归测试。

本轮不包含：

- 新增监听地址、认证方式或外部服务。
- 将代理改为通用 OpenAI / Anthropic API 实现。
- 支持现有转换器明确拒绝的输入类型。
- 上游服务不支持的工具、图像或推理功能。

## Anthropic 工具历史转换

### 输入映射

`src/anthropic.mjs` 不再创建 `[Observation]` 文本或注入关联系统提示。

Anthropic assistant message 中的 `tool_use` 内容块转换为一个 Chat Completions assistant message：

```json
{
  "role": "assistant",
  "content": "同轮文本；无文本时为 null",
  "tool_calls": [
    {
      "id": "toolu_abc",
      "type": "function",
      "function": {
        "name": "read_file",
        "arguments": "{\"path\":\"a.txt\"}"
      }
    }
  ]
}
```

每个 `tool_use.input` 必须序列化为 JSON 字符串。工具调用 ID、函数名和参数顺序保持输入语义。

Anthropic user message 中的每个 `tool_result` 转换为一条 Chat Completions tool message：

```json
{
  "role": "tool",
  "tool_call_id": "toolu_abc",
  "content": "工具结果文本"
}
```

文本与工具结果混合时，普通用户文本保持为 user message；每个工具结果仍独立成为 tool message。非文本工具结果内容或缺失 `tool_use_id` 返回 Anthropic 格式 400，而不是静默丢弃。

### 输出映射

非流式和流式上游 `tool_calls` 继续映射为 Anthropic `tool_use`。流式工具调用的 ID、名称与 JSON 参数增量保持一致；已经发出的内容块 ID 不会在后续上游 frame 中被替换。

## 上游请求生命周期

### 控制器与超时

`src/server.mjs` 为每个 POST 请求创建一个 `AbortController`，并将其 `signal` 传给 `fetch`。

- `IBMICA_REQUEST_TIMEOUT_MS` 控制上游 deadline，默认 `120000` 毫秒。
- 环境变量存在时必须是十进制正整数；空值、零、负数、小数或非数字值在启动时使配置解析显式失败，避免在生产环境静默回退。
- HTTP 请求被中止、客户端响应关闭或本地 socket 关闭时，立即 abort 上游 fetch / 流读取。
- 在请求正常完成后移除事件监听器并清理计时器。

### 错误语义

| 情况 | 尚未开始响应 | 已开始 SSE 响应 |
| --- | --- | --- |
| 上游非 2xx | 保持当前协议形状和上游 HTTP 状态 | 不适用 |
| 网络错误 | 502 协议错误 | SSE `error` 后结束 |
| 上游 deadline | 504 协议错误 | SSE `error` 后结束 |
| 上游 SSE 格式错误或无 `[DONE]` | 不适用 | SSE `error` 后结束，不能发送完成事件 |
| 客户端断连 | 不写响应 | 不写响应，仅中止上游 |

OpenAI Responses 路由使用现有 OpenAI 风格错误体；Anthropic Messages 路由使用 Anthropic 风格错误体。客户端不接收上游 body、认证信息或不受控 header。

## 共享 SSE 解码层

新增 `src/sse.mjs`，提供异步迭代器，将上游 `ReadableStream` 转换为逐条 SSE `data` 字符串。

该层只负责帧边界与文本解码：

- 支持 LF 与 CRLF 分隔符。
- 支持跨 chunk 的 frame。
- 用 `TextDecoder` 的流模式处理 UTF-8 多字节字符跨 chunk 情况，并在流结束时 flush decoder。
- 合并同一 frame 的多行 `data:` 内容。
- 忽略注释帧、空帧和不含 `data:` 的 frame。
- 不解析 JSON，也不解释 `[DONE]`。

`chatSseToResponseEvents` 和 `chatSseToAnthropicEvents` 使用这个迭代器，各自保留其协议事件状态机、JSON 校验和 `[DONE]` 终止要求。

## Usage 映射

上游流式请求增加：

```json
{
  "stream_options": { "include_usage": true }
}
```

仅在 `stream: true` 时添加此字段。映射器保存最后一个包含 `usage` 的上游 payload：

- `prompt_tokens` 映射为 `input_tokens`。
- `completion_tokens` 映射为 `output_tokens`。
- Anthropic 在最终 `message_delta.usage` 返回可得的 `output_tokens`；若上游在开始前无法提供输入 token，则 `message_start` 保持 `0`，不猜测。
- Responses 的最终 `response.completed.response` 使用原生 `usage` 对象：`{ input_tokens, output_tokens, total_tokens }`；前两者分别来自上游 `prompt_tokens` 与 `completion_tokens`，`total_tokens` 取两者之和。
- 上游没有 usage 时，Anthropic 的必填 usage 字段写 `0`；Responses 的 `usage` 对象省略。

非流式路径从 Chat Completions completion 的 `usage` 映射 Anthropic usage 和 Responses 原生 usage；流式路径使用最后一个带 usage 的 payload。

## 安全可观测性

日志继续通过注入的 `log` 函数输出。每次请求记录以下安全元数据：

```json
{
  "method": "POST",
  "path": "/v1/messages",
  "status": 200,
  "durationMs": 123,
  "outcome": "completed",
  "upstreamStatus": 200,
  "upstreamRequestId": "可选白名单值"
}
```

`outcome` 仅可为 `completed`、`client_abort`、`timeout`、`upstream_error` 或 `proxy_error`。

严格禁止写入：

- `Authorization` 与 API key。
- 任意请求或响应 body。
- query string。
- 非白名单上游 header。

仅当上游存在预定义的安全关联 header（例如 `x-request-id`）时才记录其值。

## 文件边界

| 文件 | 责任 |
| --- | --- |
| `src/anthropic.mjs` | Anthropic 输入/输出与事件映射；工具历史标准化 |
| `src/server.mjs` | 路由、上游调用生命周期、错误响应、日志组装 |
| `src/sse.mjs` | 独立的上游 SSE `data` payload 解码 |
| `src/upstream.mjs` | 请求超时配置的解析（如采用集中配置） |
| `test/anthropic.test.mjs` | Anthropic 工具历史和 usage 映射测试 |
| `test/server.test.mjs` | 超时、断连、错误语义、日志和 Responses 流式回归 |
| `test/sse.test.mjs` | SSE 解码器的帧边界和 UTF-8 单元测试 |
| `README.md` / `CLAUDE.md` | 新环境变量、行为限制与运行说明 |

## 验收测试

### Anthropic 工具历史

- 单工具调用及其结果。
- 多个工具调用和多个工具结果。
- 同一 assistant message 的文本与 `tool_use`。
- 连续两轮工具调用。
- 缺失工具调用 ID、非文本工具结果和不支持内容返回 Anthropic 400。
- 不再生成 `[Observation]` 文本或系统提示。

### 生命周期与错误

- 客户端断连触发 fetch signal abort。
- deadline 返回 504，且上游 fetch 被中止。
- 已开始的 SSE 流在 timeout、非法 JSON 或缺少 `[DONE]` 时只发送 error，不发送完成事件。
- 客户端断连后不调用 `response.write`。

### SSE 解码

- LF、CRLF、多行 `data:`、注释与空 frame。
- frame 与 UTF-8 字符跨 chunk。
- 流尾 decoder flush。
- JSON 解析错误仍由调用方标记为协议错误。

### Usage 与日志

- 带和不带 upstream usage 的非流式与流式响应。
- 流式 Anthropic 最终 usage 正确映射。
- 日志含耗时、结果、上游状态和白名单请求 ID。
- 日志不含 query、body、请求/响应头或 API key。

### 回归

- `npm test` 全部通过。
- `npm run test:launcher`、`npm run test:proxy-launcher` 和 `npm run test:codex-client-launcher` 全部通过。

## 分阶段交付

1. 实现并测试 Anthropic 标准工具历史转换，移除 Observation 兼容路径。
2. 增加共享 SSE 解码器并迁移两条流式转换路径。
3. 加入上游 deadline、客户端断连取消和一致的错误分类。
4. 加入 usage 映射与安全生命周期日志。
5. 扩充回归测试，并更新 README 与 CLAUDE.md。

每阶段必须通过相关测试后才进入下一阶段；所有阶段完成后执行完整 Node 和 PowerShell 测试集。

## Fix round 1 report

- 状态：完成。
- 根因：断连后仍可能继续消费一个忽略 abort signal 的上游流；回归测试也错误引用了未定义的 `writes` 变量，导致测试本身失败。
- 修复：将断连状态作为所有后续响应写入和结束操作的前置条件，并让回归测试记录 `response.write` 与 `response.end` 操作，在释放上游流后断言没有新增操作。
- 验证：`node --test test/upstream.test.mjs test/server.test.mjs`，21 项通过。

## Final fix wave report

- 状态：完成。
- 修复：集中上游端点解析；默认请求 `https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions`，并支持通过 `IBMICA_BASE_URL`、`IBMICA_API_PATH` 与 `IBMICA_CHAT_COMPLETIONS_PATH` 组成端点。`IBMICA_CHAT_COMPLETIONS_URL` 继续以精确 URL 形式优先覆盖。
- 一致性：代理和 `scripts/validate-live.mjs` 现在使用同一个上游配置和 URL 解析器，避免两条调用路径使用不同的默认值或路径拼接规则。
- 回归：新增默认端点和精确 URL 覆盖的单元测试；保留未指定组合路径时的原有 `/chat/completions` 行为。
- 验证：`npm test`（51 项通过）；`npm run test:launcher`（通过）；`powershell -NoProfile -ExecutionPolicy Bypass -File test/health-check-deadline.ps1`（通过）。
- 现场验证：未运行 `node .\scripts\validate-live.mjs`，因为它需要 `IBMICA_API_KEY` 和一个有意启动的本地代理。
