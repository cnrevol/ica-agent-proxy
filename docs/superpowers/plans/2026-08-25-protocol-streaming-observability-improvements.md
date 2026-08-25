# Protocol, Streaming, and Observability Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the ICA local proxy preserve Anthropic tool-call semantics, safely cancel abandoned or timed-out upstream work, share robust SSE decoding, and expose accurate usage and safe request lifecycle metadata.

**Architecture:** Keep the protocol-specific mapping state machines in `src/anthropic.mjs` and `src/server.mjs`, but extract raw upstream SSE framing into `src/sse.mjs`. Centralize timeout configuration in `src/upstream.mjs`; `createProxyServer` owns request abort lifecycle, protocol-specific error serialization, upstream outcome classification, and safe logging.

**Tech Stack:** Node.js 18+ ESM, Node built-ins (`node:http`, `node:test`, `AbortController`, `TextDecoder`), PowerShell launch scripts. No third-party dependencies.

**Spec:** `docs/improvements/2026-08-25-protocol-streaming-observability-improvement-design.md`

## Global Constraints

- Use Node.js 18+ and only Node built-ins; do not add dependencies.
- Proxy must continue to bind only to `127.0.0.1`.
- Keep `/v1/responses` and `/v1/messages` routes and their existing explicit compatibility failures.
- Never log request/response bodies, query strings, arbitrary headers, `Authorization`, or `IBMICA_API_KEY`.
- Preserve upstream Chat Completions as the only upstream protocol.
- `IBMICA_REQUEST_TIMEOUT_MS` defaults to `120000`; when provided it must be a decimal positive integer or startup fails.
- Run the focused test after each task and the complete Node and PowerShell suites before considering the work done.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/anthropic.mjs` | Convert Anthropic tool history to/from native Chat Completions structures and map Anthropic streaming events. |
| `src/sse.mjs` | Decode an upstream byte/string stream into one `data` payload per SSE frame. |
| `src/server.mjs` | Route requests, issue cancellable upstream fetches, emit Responses events, map errors, attach usage, and log safe lifecycle metadata. |
| `src/upstream.mjs` | Resolve and validate upstream URL, key, and request timeout configuration. |
| `src/index.mjs` | Pass resolved timeout configuration into the proxy and print only safe log fields. |
| `test/anthropic.test.mjs` | Verify Anthropic native tool-history and streaming usage mapping. |
| `test/sse.test.mjs` | Verify SSE framing behavior independently from either protocol mapper. |
| `test/server.test.mjs` | Verify Responses streaming, cancellation, timeout, safe logs, usage, and error behavior. |
| `test/upstream.test.mjs` | Verify timeout defaults and invalid timeout configuration. |
| `scripts/validate-live.mjs` | Assert live Anthropic tool continuation reaches the proxy in native Chat Completions form. |
| `README.md`, `CLAUDE.md` | Document timeout configuration and standard Anthropic tool-history behavior. |

### Task 1: Preserve Anthropic Tool History as Native Chat Messages

**Files:**
- Modify: `src/anthropic.mjs:1-31`, `src/anthropic.mjs:162-256`
- Modify: `test/anthropic.test.mjs:66-137`
- Modify: `scripts/validate-live.mjs:58-75`

**Interfaces:**
- Consumes: Anthropic `messages` containing `text`, `tool_use`, and `tool_result` blocks.
- Produces: `anthropicRequestToChat(request)` returns Chat Completions messages using `{ role: 'assistant', content: string | null, tool_calls }` and `{ role: 'tool', tool_call_id, content }`.
- Produces: malformed tool history throws `{ status: 400, body: anthropicError(message, 'invalid_request_error') }`.

- [ ] **Step 1: Write failing native tool-history tests**

Replace the existing Observation-flattening expectation with a native Chat Completions expectation:

```js
assert.deepEqual(chatRequest.messages, [
  {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id: 'call_0',
      type: 'function',
      function: { name: 'read_file', arguments: '{"path":"a.txt"}' }
    }]
  },
  { role: 'tool', tool_call_id: 'call_0', content: 'ok' }
]);
assert.equal(chatRequest.messages.some((message) => message.content?.includes('[Observation]')), false);
```

Add tests for: (a) assistant text plus two `tool_use` blocks, (b) a user message containing text and two `tool_result` blocks, and (c) missing `tool_use_id` and a non-text `tool_result.content` returning Anthropic 400.

- [ ] **Step 2: Run focused tests to verify failure**

Run: `node --test test/anthropic.test.mjs`

Expected: FAIL because the converter still emits `[Observation]` text and an Observation system prompt.

- [ ] **Step 3: Implement minimal native conversion**

Remove `OBSERVATION_HISTORY_SYSTEM_PROMPT`, `hasToolHistory`, `toolUseText`, and `toolResultText`. Replace the array-content branch of `anthropicMessageToChat` with logic equivalent to:

```js
const text = message.content
  .filter((part) => part.type === 'text')
  .map((part) => part.text ?? '')
  .join('');
const toolUses = message.content.filter((part) => part.type === 'tool_use');
const toolResults = message.content.filter((part) => part.type === 'tool_result');

if (message.role === 'assistant' && toolResults.length > 0) {
  throw compatibilityError('Anthropic assistant messages cannot contain tool_result content.');
}
if (message.role === 'user' && toolUses.length > 0) {
  throw compatibilityError('Anthropic user messages cannot contain tool_use content.');
}

const converted = [];
if (message.role === 'assistant' && toolUses.length > 0) {
  converted.push({
    role: 'assistant',
    content: text || null,
    tool_calls: toolUses.map((part) => ({
      id: requiredString(part.id, 'tool_use id'),
      type: 'function',
      function: {
        name: requiredString(part.name, 'tool_use name'),
        arguments: JSON.stringify(part.input ?? {})
      }
    }))
  });
} else if (text) {
  converted.push({ role: message.role, content: text });
}
for (const part of toolResults) {
  converted.push({
    role: 'tool',
    tool_call_id: requiredString(part.tool_use_id, 'tool_result tool_use_id'),
    content: toolResultContent(part.content)
  });
}
return converted;
```

Implement `requiredString(value, field)` and `toolResultContent(value)` locally. `toolResultContent` accepts a string or an array containing only `{ type: 'text', text: string }`; any other block fails with `compatibilityError`.

Keep messages with an empty ordinary content array as `{ role, content: '' }` so existing non-tool behavior remains compatible.

- [ ] **Step 4: Update the live validation continuation**

In `scripts/validate-live.mjs`, retain the existing Anthropic tool continuation request but change its postcondition to verify that the proxy returned a normal response; do not print request bodies or tool arguments. The existing call already exercises an assistant `tool_use` followed by a user `tool_result`.

- [ ] **Step 5: Run focused tests to verify success**

Run: `node --test test/anthropic.test.mjs`

Expected: PASS, including native multi-tool conversion and invalid-history 400 cases.

- [ ] **Step 6: Commit the completed task**

```bash
git add src/anthropic.mjs test/anthropic.test.mjs scripts/validate-live.mjs
git commit -m "feat: preserve Anthropic tool history"
```

### Task 2: Extract a Reusable, Byte-Safe SSE Payload Decoder

**Files:**
- Create: `src/sse.mjs`
- Create: `test/sse.test.mjs`
- Modify: `src/anthropic.mjs:65-153`
- Modify: `src/server.mjs:140-208`

**Interfaces:**
- Produces: `export async function* sseDataPayloads(readable)` yielding one `string` per SSE frame with data.
- Consumes: Node async iterables, Web `ReadableStream` async iterables, strings, or `Uint8Array` chunks.
- Guarantees: frame detection supports `\n\n` / `\r\n\r\n`; multi-line data is newline-joined; comments and non-data frames yield nothing; a final buffered decoder fragment is processed.

- [ ] **Step 1: Write failing decoder tests**

Create `test/sse.test.mjs` with a `collect` helper and `Readable.from`. Add exact expectations:

```js
assert.deepEqual(await collect(sseDataPayloads(Readable.from([
  ': keepalive\n\n',
  'event: ignored\ndata: first\ndata: second\n\n',
  'data: [DONE]\r\n\r\n'
]))), ['first\nsecond', '[DONE]']);
```

Add a UTF-8 split test using `Buffer.from('data: 你\n\n')` split between bytes of `你`, and assert the yielded payload is exactly `'你'`. Add a trailing no-data frame assertion that yields no item.

- [ ] **Step 2: Run focused test to verify failure**

Run: `node --test test/sse.test.mjs`

Expected: FAIL with `ERR_MODULE_NOT_FOUND` for `src/sse.mjs`.

- [ ] **Step 3: Implement `sseDataPayloads`**

Create `src/sse.mjs`:

```js
export async function* sseDataPayloads(readable) {
  if (!readable) throw new Error('Upstream stream has no body.');
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of readable) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    yield* framesFromBuffer(() => buffer, (next) => { buffer = next; });
  }
  buffer += decoder.decode();
  yield* framesFromBuffer(() => buffer, (next) => { buffer = next; });
}
```

Implement `framesFromBuffer(getBuffer, setBuffer)` as a generator that repeatedly finds `/\r?\n\r?\n/`, removes one complete frame, splits it by `/\r?\n/`, selects lines beginning with `data:`, removes only the optional single space following `data:`, and yields newline-joined data only when non-empty. Do not parse JSON or special-case `[DONE]`.

- [ ] **Step 4: Migrate both protocol mappers**

Import `sseDataPayloads` into `src/server.mjs` and `src/anthropic.mjs`. Replace the duplicate `TextDecoder`, buffer, boundary loop, and `data:` extraction with:

```js
for await (const data of sseDataPayloads(readable)) {
  if (data === '[DONE]') {
    // Existing protocol-specific completion logic.
  }
  const payload = JSON.parse(data);
  // Existing protocol-specific delta mapping.
}
```

Keep each mapper's existing malformed JSON error and missing `[DONE]` error behavior unchanged.

- [ ] **Step 5: Run decoder and protocol regression tests**

Run: `node --test test/sse.test.mjs test/server.test.mjs test/anthropic.test.mjs`

Expected: PASS. Existing LF, CRLF, malformed JSON, and premature-stream tests still pass.

- [ ] **Step 6: Commit the completed task**

```bash
git add src/sse.mjs test/sse.test.mjs src/server.mjs src/anthropic.mjs test/server.test.mjs test/anthropic.test.mjs
git commit -m "refactor: share upstream SSE decoding"
```

### Task 3: Add Validated Upstream Deadlines and Client-Abort Cleanup

**Files:**
- Modify: `src/upstream.mjs:5-28`
- Modify: `test/upstream.test.mjs:1-60`
- Modify: `src/index.mjs:4-9`
- Modify: `src/server.mjs:18-137`
- Modify: `test/server.test.mjs:171-212`

**Interfaces:**
- Produces: `resolveUpstreamConfig(env)` returns `{ apiKey, upstreamBaseUrl, upstreamChatCompletionsUrl, requestTimeoutMs }`.
- Consumes: `IBMICA_REQUEST_TIMEOUT_MS`; absent means `120000`, supplied means `/^[1-9]\d*$/` and a safe finite JavaScript number.
- Consumes: `createProxyServer({ requestTimeoutMs })` and passes an abort signal to every upstream fetch.
- Guarantees: client disconnect sets outcome `client_abort` and aborts upstream without writing another response; deadline sets outcome `timeout` and produces HTTP 504 before headers or SSE `error` after headers.

- [ ] **Step 1: Write failing timeout-config tests**

Add to `test/upstream.test.mjs`:

```js
assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' }).requestTimeoutMs, 120000);
assert.equal(resolveUpstreamConfig({
  IBMICA_API_KEY: 'secret',
  IBMICA_REQUEST_TIMEOUT_MS: '2500'
}).requestTimeoutMs, 2500);
for (const value of ['', '0', '-1', '1.5', 'abc']) {
  assert.throws(() => resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret', IBMICA_REQUEST_TIMEOUT_MS: value
  }), /IBMICA_REQUEST_TIMEOUT_MS/);
}
```

- [ ] **Step 2: Run the upstream test to verify failure**

Run: `node --test test/upstream.test.mjs`

Expected: FAIL because `requestTimeoutMs` is absent and invalid values are accepted.

- [ ] **Step 3: Implement timeout configuration**

In `src/upstream.mjs`, add:

```js
export const DEFAULT_IBMICA_REQUEST_TIMEOUT_MS = 120000;

export function resolveRequestTimeoutMs(value) {
  if (value === undefined) return DEFAULT_IBMICA_REQUEST_TIMEOUT_MS;
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error('IBMICA_REQUEST_TIMEOUT_MS must be a positive integer.');
  }
  const timeout = Number(value);
  if (!Number.isSafeInteger(timeout)) {
    throw new Error('IBMICA_REQUEST_TIMEOUT_MS must be a safe positive integer.');
  }
  return timeout;
}
```

Add `requestTimeoutMs: resolveRequestTimeoutMs(env.IBMICA_REQUEST_TIMEOUT_MS)` to the config object. Spread this config into `createProxyServer` in `src/index.mjs` as it already does.

- [ ] **Step 4: Write failing abort and timeout server tests**

Add a test with a `fetchImpl` that captures `init.signal` and never resolves. Start a request, destroy the client-side request/socket, then assert `signal.aborted === true` and no additional write occurs.

Add a server created with `requestTimeoutMs: 10` and a fetch implementation that waits for `init.signal` to abort. Assert a non-streaming `/v1/responses` request returns status 504 with an OpenAI error body; assert a streaming request which has emitted one valid chunk contains `event: error` and not `event: response.completed`.

Use a helper that rejects on `signal.abort`:

```js
function pendingFetchUntilAbort(_url, init) {
  return new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
}
```

- [ ] **Step 5: Implement a per-request abort lifecycle**

In `createProxyServer`, default `requestTimeoutMs = 120000`. At the top of each request handler create an `AbortController`, track `outcome = 'completed'`, and install one-shot handlers on `request` `aborted` and `response` `close` that set `outcome = 'client_abort'` and call `controller.abort()` only when the response has not normally finished.

Create the deadline before invoking fetch:

```js
const timeout = setTimeout(() => {
  outcome = 'timeout';
  controller.abort(new Error('Upstream request timed out.'));
}, requestTimeoutMs);
```

Pass `{ signal: controller.signal }` into both upstream fetch init objects. In `finally`, clear the timer and remove listeners. If the caught error occurs after a client abort, return without writing. If `outcome === 'timeout'`, serialize a 504 JSON error before headers, or the existing protocol's SSE error after headers. Classify other fetch failures as `upstream_error`.

Do not abort a request merely because `response.close` fires after `response.end()`; use `response.writableEnded` to distinguish normal completion.

- [ ] **Step 6: Run focused lifecycle tests**

Run: `node --test test/upstream.test.mjs test/server.test.mjs`

Expected: PASS, including timeout 504, streaming error, and client disconnect abort assertions.

- [ ] **Step 7: Commit the completed task**

```bash
git add src/upstream.mjs test/upstream.test.mjs src/index.mjs src/server.mjs test/server.test.mjs
git commit -m "feat: cancel timed-out proxy requests"
```

### Task 4: Map Usage and Emit Safe Lifecycle Metadata

**Files:**
- Modify: `src/server.mjs:18-247`
- Modify: `src/anthropic.mjs:33-153`
- Modify: `test/server.test.mjs:58-232`
- Modify: `test/anthropic.test.mjs:139-176`
- Modify: `src/index.mjs:6-13`
- Modify: `README.md:17-43`, `README.md:156-173`
- Modify: `CLAUDE.md:5-41`, `CLAUDE.md:54-61`

**Interfaces:**
- Produces: streaming upstream payloads include `stream_options: { include_usage: true }`.
- Produces: `responseObject(id, model, output, status, usage)` attaches `usage` only when supplied, with `{ input_tokens, output_tokens, total_tokens }`.
- Produces: Anthropic final `message_delta.usage` maps final `completion_tokens`; non-streaming Anthropic uses existing input/output mapping.
- Produces: log entries contain only `{ method, path, status, durationMs, outcome, upstreamStatus?, upstreamRequestId? }`.

- [ ] **Step 1: Write failing usage tests**

In `test/server.test.mjs`, make a stream frame sequence ending in:

```js
'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
'data: [DONE]\n\n'
```

Assert the initial upstream JSON includes `stream_options: { include_usage: true }` and the `response.completed` event contains:

```js
usage: { input_tokens: 7, output_tokens: 3, total_tokens: 10 }
```

In `test/anthropic.test.mjs`, add a comparable final usage frame and assert the final `message_delta` event includes `usage: { output_tokens: 3 }`. Add no-usage cases asserting Responses omits `usage` and Anthropic keeps `{ output_tokens: 0 }`.

- [ ] **Step 2: Run focused usage tests to verify failure**

Run: `node --test test/server.test.mjs test/anthropic.test.mjs`

Expected: FAIL because stream options are absent and completed events do not include mapped usage.

- [ ] **Step 3: Implement usage collection and output mapping**

When building a streaming `chatRequest`, append:

```js
...(chatRequest.stream ? { stream_options: { include_usage: true } } : {})
```

In each streaming mapper, initialize `let usage;`. After parsing each payload, if `payload.usage` is present, set `usage = payload.usage`. At `[DONE]`, use helpers:

```js
function responseUsage(usage) {
  if (!usage) return undefined;
  const input_tokens = usage.prompt_tokens ?? 0;
  const output_tokens = usage.completion_tokens ?? 0;
  return { input_tokens, output_tokens, total_tokens: input_tokens + output_tokens };
}

function anthropicOutputUsage(usage) {
  return { output_tokens: usage?.completion_tokens ?? 0 };
}
```

Extend `responseObject` to conditionally add `usage`. Pass `responseUsage(usage)` to `response.completed`; for non-streaming `/v1/responses`, map `completion.usage` with the same helper. In Anthropic's `[DONE]` `message_delta`, use `anthropicOutputUsage(usage)`.

- [ ] **Step 4: Write failing safe-log tests**

Add tests with an upstream response having headers `x-request-id: 'safe-id'` and `x-secret: 'do-not-log'`. Make a request URL include `?token=leak-me` and body include `'body-secret'`; assert the final log entry exactly contains safe fields and does not stringify or contain any of `leak-me`, `body-secret`, API key, `x-secret`, or authorization text.

Add a timeout test asserting `{ outcome: 'timeout', status: 504 }`, and an upstream 500 test asserting `{ outcome: 'upstream_error', upstreamStatus: 500 }`.

- [ ] **Step 5: Implement safe log enrichment**

At handler start record `const startedAt = performance.now();`, `let upstreamStatus;`, and `let upstreamRequestId;`. Immediately after each upstream fetch resolves, set:

```js
upstreamStatus = upstream.status;
upstreamRequestId = upstream.headers.get('x-request-id') ?? undefined;
```

Keep parsing the request URL only through `.pathname`. In `finally`, log exactly:

```js
log({
  method: request.method,
  path: pathname,
  status,
  durationMs: Math.round(performance.now() - startedAt),
  outcome,
  ...(upstreamStatus === undefined ? {} : { upstreamStatus }),
  ...(upstreamRequestId === undefined ? {} : { upstreamRequestId })
});
```

Set `outcome = 'upstream_error'` before serializing non-2xx or non-abort fetch errors. Retain `client_abort`, `timeout`, and `proxy_error` from Task 3. Update `src/index.mjs` to print only method, path, status, duration, outcome, and optional upstream status/request ID; never stringify the entire entry.

- [ ] **Step 6: Update operational documentation**

In `README.md` document:

```powershell
$env:IBMICA_REQUEST_TIMEOUT_MS = '120000' # optional; default is 120000
```

State that invalid values prevent startup, the proxy cancels upstream work when a client disconnects, and request logs include safe lifecycle metadata only. Replace any documentation implying Anthropic tool history becomes Observation text with the native Chat Completions tool-call description.

In `CLAUDE.md`, add the same timeout default/validation and native Anthropic tool-history behavior to the architecture section and test commands, including `node --test test\sse.test.mjs`.

- [ ] **Step 7: Run all verification commands**

Run:

```bash
npm test && npm run test:launcher && powershell -NoProfile -ExecutionPolicy Bypass -File test/health-check-deadline.ps1
```

Expected: all Node tests and all three PowerShell launcher checks pass.

- [ ] **Step 8: Commit the completed task**

```bash
git add src/server.mjs src/anthropic.mjs test/server.test.mjs test/anthropic.test.mjs src/index.mjs README.md CLAUDE.md
git commit -m "feat: report proxy usage and lifecycle"
```

## Final Verification

- [ ] Inspect `git diff main...HEAD` and `git status --short`; verify only intended source, tests, and documentation changes are included.
- [ ] Run `npm test && npm run test:launcher && powershell -NoProfile -ExecutionPolicy Bypass -File test/health-check-deadline.ps1` and capture the successful output.
- [ ] If `IBMICA_API_KEY` is available and a local proxy is intentionally running, run `node .\scripts\validate-live.mjs`; otherwise explicitly record that live validation was skipped because it needs credentials and a running proxy.
- [ ] Request a code review with focus on lifecycle cleanup, protocol event ordering, safe logs, and tool-history conversion before merging.
