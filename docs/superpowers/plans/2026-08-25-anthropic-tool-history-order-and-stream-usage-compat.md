# Anthropic Tool History Order and Stream Usage Compatibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the verified Anthropic tool continuation 400 by preserving tool result ordering, and make upstream streaming usage requests optional for gateway compatibility.

**Architecture:** Keep Anthropic request normalization in `src/anthropic.mjs`; change only the array-content ordering logic so `tool_result` blocks are emitted exactly where they occur relative to text runs. Keep stream usage support in `src/server.mjs`, but gate the outbound `stream_options: { include_usage: true }` field behind a resolved config flag from `src/upstream.mjs`.

**Tech Stack:** Node.js ESM, Node built-in `node:test`, PowerShell launch scripts. No new dependencies.

**Spec:** `docs/improvements/2026-08-25-protocol-streaming-observability-improvement-design.md`, plus live verification on 2026-08-25 showing `stream_options.include_usage` returns HTTP 200 while misordered `assistant tool_calls -> user -> tool` returns HTTP 400.

## Global Constraints

- Keep the proxy bound only to `127.0.0.1`.
- Do not log API keys, authorization headers, request bodies, response bodies, or query strings.
- Preserve existing `/v1/responses` and `/v1/messages` behavior except for the explicitly fixed ordering and optional stream usage flag.
- Do not add dependencies.
- Write failing tests before production changes.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/anthropic.mjs` | Preserve Anthropic user content ordering when converting text and `tool_result` blocks to Chat Completions messages. |
| `src/server.mjs` | Include upstream `stream_options` only when the proxy configuration enables streaming usage requests. |
| `src/upstream.mjs` | Resolve `IBMICA_INCLUDE_STREAM_USAGE` with a safe default. |
| `src/index.mjs` | Pass the resolved stream usage flag into `createProxyServer`. |
| `test/anthropic.test.mjs` | Regression coverage for `tool_result` followed by user text. |
| `test/server.test.mjs` | Regression coverage that stream usage is disabled by default and enabled when configured. |
| `test/upstream.test.mjs` | Configuration coverage for `IBMICA_INCLUDE_STREAM_USAGE`. |
| `README.md`, `CLAUDE.md` | Document the stream usage compatibility switch and corrected tool history ordering. |

### Task 1: Preserve Anthropic Tool Result Ordering

**Files:**
- Modify: `test/anthropic.test.mjs`
- Modify: `src/anthropic.mjs`

**Interfaces:**
- Consumes: Anthropic user messages with ordered content blocks containing `text` and `tool_result`.
- Produces: Chat Completions messages that preserve the relative order of text runs and tool result messages.

- [x] **Step 1: Write a failing regression test**

Add a test showing that a user message with `tool_result` followed by `text` converts to a `tool` message followed by a `user` message:

```js
test('anthropic conversion preserves tool result before following user text', () => {
  const chatRequest = anthropicRequestToChat({
    model: 'gpt-5.6-terra-dzus',
    messages: [
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'call_0', name: 'read_file', input: { path: 'a.txt' } }]
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_0', content: 'ok' },
          { type: 'text', text: 'Continue.' }
        ]
      }
    ]
  });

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
    { role: 'tool', tool_call_id: 'call_0', content: 'ok' },
    { role: 'user', content: 'Continue.' }
  ]);
});
```

- [x] **Step 2: Verify red**

Run: `node --test --test-isolation=none test/anthropic.test.mjs`

Expected: FAIL because current code emits `{ role: 'user', content: 'Continue.' }` before the tool result.

- [x] **Step 3: Implement minimal ordered conversion**

Replace the user-message array branch in `anthropicMessageToChat` with ordered traversal:

```js
if (message.role === 'user') {
  const converted = [];
  let text = '';
  const flushText = () => {
    if (text) {
      converted.push({ role: 'user', content: text });
      text = '';
    }
  };
  for (const part of message.content) {
    if (part.type === 'text') text += part.text;
    if (part.type === 'tool_result') {
      flushText();
      converted.push({
        role: 'tool',
        tool_call_id: requiredString(part.tool_use_id, 'tool_result tool_use_id'),
        content: toolResultContent(part.content)
      });
    }
  }
  flushText();
  if (converted.length === 0) converted.push({ role: 'user', content: '' });
  return converted;
}
```

Keep assistant `tool_use` conversion unchanged.

- [x] **Step 4: Verify green**

Run: `node --test --test-isolation=none test/anthropic.test.mjs`

Expected: PASS.

### Task 2: Gate Upstream Stream Usage Requests

**Files:**
- Modify: `test/upstream.test.mjs`
- Modify: `test/server.test.mjs`
- Modify: `src/upstream.mjs`
- Modify: `src/server.mjs`
- Modify: `src/index.mjs`

**Interfaces:**
- Consumes: optional `IBMICA_INCLUDE_STREAM_USAGE`.
- Produces: `resolveUpstreamConfig(env).includeStreamUsage` as a boolean.
- Produces: streaming upstream requests include `stream_options: { include_usage: true }` only when `includeStreamUsage === true`.

- [x] **Step 1: Write failing config tests**

Add tests:

```js
assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' }).includeStreamUsage, false);
assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret', IBMICA_INCLUDE_STREAM_USAGE: 'true' }).includeStreamUsage, true);
for (const value of ['false', '0', '']) {
  assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret', IBMICA_INCLUDE_STREAM_USAGE: value }).includeStreamUsage, false);
}
assert.throws(() => resolveUpstreamConfig({
  IBMICA_API_KEY: 'secret',
  IBMICA_INCLUDE_STREAM_USAGE: 'yes'
}), /IBMICA_INCLUDE_STREAM_USAGE/);
```

- [x] **Step 2: Write failing server tests**

Change the existing streamed usage tests to pass `includeStreamUsage: true` when they expect `stream_options`.

Add a new server test:

```js
test('streamed upstream requests omit usage options by default', async () => {
  let chatRequest;
  const server = createProxyServer({
    apiKey: 'test',
    upstreamBaseUrl: 'https://upstream.test/v1',
    log() {},
    fetchImpl: async (_url, init) => {
      chatRequest = JSON.parse(init.body);
      return new Response(sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', 'data: [DONE]\n\n']));
    }
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    assert.equal(response.status, 200);
    await response.text();
    assert.equal(Object.hasOwn(chatRequest, 'stream_options'), false);
  } finally {
    await close(server);
  }
});
```

- [x] **Step 3: Verify red**

Run: `node --test --test-isolation=none test/upstream.test.mjs test/server.test.mjs test/anthropic.test.mjs`

Expected: FAIL because `includeStreamUsage` does not exist and server always sends `stream_options`.

- [x] **Step 4: Implement minimal config and server gate**

In `src/upstream.mjs`, add:

```js
export function resolveIncludeStreamUsage(value) {
  if (value === undefined || value === '' || value === 'false' || value === '0') return false;
  if (value === 'true' || value === '1') return true;
  throw new Error('IBMICA_INCLUDE_STREAM_USAGE must be true, false, 1, 0, or empty.');
}
```

Add `includeStreamUsage: resolveIncludeStreamUsage(env.IBMICA_INCLUDE_STREAM_USAGE)` to `resolveUpstreamConfig`.

In `createProxyServer`, accept `includeStreamUsage = false` and build:

```js
const chatRequest = {
  ...translatedRequest,
  ...(translatedRequest.stream && includeStreamUsage ? { stream_options: { include_usage: true } } : {})
};
```

`src/index.mjs` already spreads resolved config, so no structural code change should be needed beyond ensuring the option is accepted.

- [x] **Step 5: Verify green**

Run: `node --test --test-isolation=none test/upstream.test.mjs test/server.test.mjs test/anthropic.test.mjs`

Expected: PASS.

### Task 3: Documentation and Final Verification

**Files:**
- Modify: `README.md`
- Modify: `CLAUDE.md`

**Interfaces:**
- Documents: `IBMICA_INCLUDE_STREAM_USAGE` defaults off.
- Documents: Anthropic `tool_result` messages remain adjacent to the relevant assistant `tool_calls` before later user text.

- [x] **Step 1: Update documentation**

Add a concise note that stream usage collection is disabled by default for IBM ICA gateway compatibility:

```powershell
$env:IBMICA_INCLUDE_STREAM_USAGE = 'true' # optional; default false
```

Mention that when disabled, upstream stream usage may be unavailable; Anthropic emits `0` for required output usage and Responses omits `usage`.

- [x] **Step 2: Run full verification**

Run:

```powershell
node --test --test-isolation=none
npm run test:launcher
npm run test:proxy-launcher
npm run test:codex-client-launcher
powershell -NoProfile -ExecutionPolicy Bypass -File test\health-check-deadline.ps1
```

Expected: all commands exit 0.

- [x] **Step 3: Run safe live probes**

Using `IBMICA_API_KEY` from environment or Machine scope, run direct HTTP status probes for:

- valid native tool history without `stream_options`: expect HTTP 200.
- valid native tool history with `stream_options`: record HTTP status.
- intentionally wrong order `assistant tool_calls -> user -> tool`: expect HTTP 400.

Do not print keys, headers, or response bodies.
