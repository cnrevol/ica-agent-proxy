import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createProxyServer, chatSseToResponseEvents } from '../src/server.mjs';

function sse(chunks) {
  return Readable.from(chunks);
}

async function collect(iterable) {
  const result = [];
  for await (const item of iterable) result.push(item);
  return result;
}

function listen(server, host = '127.0.0.1') {
  return new Promise((resolve) => server.listen(0, host, resolve));
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

function mockFetch(response) {
  return async () => response;
}

test('health endpoint responds from a loopback-bound server', async () => {
  const server = createProxyServer({
    fetchImpl: mockFetch(), apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {}
  });
  await listen(server);
  try {
    assert.equal(server.address().address, '127.0.0.1');
    const result = await fetch(`http://127.0.0.1:${server.address().port}/health`);
    assert.deepEqual(await result.json(), { status: 'ok' });
  } finally {
    await close(server);
  }
});

test('models endpoint and unknown routes return OpenAI-shaped JSON', async () => {
  const server = createProxyServer({
    fetchImpl: mockFetch(), apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {}
  });
  await listen(server);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.deepEqual(await (await fetch(`${base}/v1/models`)).json(), { object: 'list', data: [], models: [] });
    const missing = await fetch(`${base}/missing`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.message, 'Not found');
  } finally {
    await close(server);
  }
});

test('streamed chat text begins with an in-progress response.created event', async () => {
  const events = await collect(chatSseToResponseEvents(
    sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', 'data: [DONE]\n\n']),
    'resp_1', 'm'
  ));
  assert.deepEqual(events[0], {
    type: 'response.created',
    response: { id: 'resp_1', object: 'response', created_at: events[0].response.created_at, model: 'm', status: 'in_progress', output: [] }
  });
  assert.equal(events.some((event) => event.type === 'response.output_text.delta' && event.delta === 'Hi'), true);
  assert.equal(events.at(-1).type, 'response.completed');
});

test('malformed upstream SSE data fails explicitly', async () => {
  await assert.rejects(
    collect(chatSseToResponseEvents(sse(['data: not-json\n\n']), 'resp_1', 'm')),
    /Malformed upstream SSE JSON frame/
  );
});

test('upstream SSE ending before DONE fails rather than completing the response', async () => {
  await assert.rejects(
    collect(chatSseToResponseEvents(sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n']), 'resp_1', 'm')),
    /ended before \[DONE\]/
  );
});

test('streamed tool calls produce item creation, argument deltas, and completion', async () => {
  const events = await collect(chatSseToResponseEvents(sse([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read","arguments":"{\\\"path\\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\\"x\\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ]), 'resp_1', 'm'));
  assert.equal(events.find((event) => event.type === 'response.output_item.added').item.type, 'function_call');
  assert.deepEqual(events.filter((event) => event.type === 'response.function_call_arguments.delta').map((event) => event.delta), ['{"path":', '"x"}']);
  assert.equal(events.at(-2).type, 'response.output_item.done');
});

test('late Chat tool IDs do not change an already emitted Responses item ID', async () => {
  const events = await collect(chatSseToResponseEvents(sse([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"read","arguments":"{"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"chat_call_1","function":{"arguments":"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ]), 'resp_1', 'm'));
  const added = events.find((event) => event.type === 'response.output_item.added');
  const argumentDelta = events.find((event) => event.type === 'response.function_call_arguments.delta');
  const done = events.find((event) => event.type === 'response.output_item.done');
  assert.equal(argumentDelta.item_id, added.item.id);
  assert.equal(done.item.id, added.item.id);
  assert.notEqual(added.item.id, 'chat_call_1');
});

test('sparse Chat tool indexes map to compact Responses output indexes', async () => {
  const events = await collect(chatSseToResponseEvents(sse([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":4,"id":"call_5","function":{"name":"read","arguments":"{}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ]), 'resp_1', 'm'));
  const itemEvents = events.filter((event) => event.type === 'response.output_item.added' || event.type === 'response.output_item.done');
  assert.deepEqual(itemEvents.map((event) => event.output_index), [0, 0]);
  assert.equal(events.at(-1).response.output.length, 1);
  assert.equal(events.at(-1).response.output[0].id, 'call_5');
});

test('standard CRLF SSE frames are translated', async () => {
  const events = await collect(chatSseToResponseEvents(sse([
    'data: {"choices":[{"delta":{"content":"Hi"}}]}\r\n\r\n',
    'data: [DONE]\r\n\r\n'
  ]), 'resp_1', 'm'));
  assert.equal(events.find((event) => event.type === 'response.output_text.delta').delta, 'Hi');
  assert.equal(events.at(-1).type, 'response.completed');
});

test('logger records only safe lifecycle metadata and upstream request ID', async () => {
  const entries = [];
  const server = createProxyServer({
    apiKey: 'api-key-secret', upstreamBaseUrl: 'https://upstream.test/v1', log(entry) { entries.push(entry); },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
      headers: { 'x-request-id': 'safe-id', 'x-secret': 'do-not-log' }
    })
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses?token=leak-me`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer client-secret' },
      body: JSON.stringify({ model: 'm', input: 'body-secret' })
    });
    assert.equal(response.status, 200);
    const entry = entries.at(-1);
    assert.deepEqual(Object.keys(entry).sort(), ['durationMs', 'method', 'outcome', 'path', 'status', 'upstreamRequestId', 'upstreamStatus']);
    assert.equal(entry.method, 'POST');
    assert.equal(entry.path, '/v1/responses');
    assert.equal(entry.status, 200);
    assert.equal(entry.outcome, 'completed');
    assert.equal(entry.upstreamStatus, 200);
    assert.equal(entry.upstreamRequestId, 'safe-id');
    assert.equal(Number.isInteger(entry.durationMs), true);
    const serialized = JSON.stringify(entry);
    for (const secret of ['leak-me', 'body-secret', 'api-key-secret', 'do-not-log', 'Bearer', 'authorization']) {
      assert.doesNotMatch(serialized, new RegExp(secret, 'i'));
    }
  } finally {
    await close(server);
  }
});

test('logger records timeout lifecycle outcome', async () => {
  const entries = [];
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', requestTimeoutMs: 10, log(entry) { entries.push(entry); },
    fetchImpl: pendingFetchUntilAbort
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi' })
    });
    assert.equal(response.status, 504);
    assert.deepEqual(entries.at(-1).outcome, 'timeout');
    assert.equal(entries.at(-1).status, 504);
  } finally {
    await close(server);
  }
});

test('logger records upstream error lifecycle outcome and status', async () => {
  const entries = [];
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log(entry) { entries.push(entry); },
    fetchImpl: mockFetch(new Response('failure', { status: 500 }))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi' })
    });
    assert.equal(response.status, 500);
    assert.equal(entries.at(-1).outcome, 'upstream_error');
    assert.equal(entries.at(-1).upstreamStatus, 500);
  } finally {
    await close(server);
  }
});

test('proxy posts translated payload and forwards non-streaming output', async () => {
  const calls = [];
  const server = createProxyServer({
    apiKey: 'secret', upstreamBaseUrl: 'https://upstream.test/v1/', log() {},
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Hello' }}],
        usage: { prompt_tokens: 7, completion_tokens: 3 }
      }), { status: 200 });
    }
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi' })
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(calls[0].url, 'https://upstream.test/v1/chat-models/chat/completions');
    assert.equal(calls[0].init.headers.authorization, 'Bearer secret');
    assert.equal(JSON.parse(calls[0].init.body).messages[0].content, 'Hi');
    assert.equal(result.object, 'response');
    assert.equal(result.output[0].content[0].text, 'Hello');
    assert.deepEqual(result.usage, { input_tokens: 7, output_tokens: 3, total_tokens: 10 });
  } finally {
    await close(server);
  }
});

test('proxy emits an SSE error rather than response.completed when upstream ends without DONE', async () => {
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: mockFetch(new Response(sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'])))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    assert.match(text, /event: error/);
    assert.doesNotMatch(text, /event: response\.completed/);
  } finally {
    await close(server);
  }
});

test('proxy emits an upstream_stream_error SSE event for malformed JSON after a valid frame', async () => {
  const entries = [];
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log(entry) { entries.push(entry); },
    fetchImpl: mockFetch(new Response(sse([
      'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
      'data: malformed-json\n\n'
    ])))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(text, /event: error/);
    assert.match(text, /"code":"upstream_stream_error"/);
    assert.doesNotMatch(text, /event: response\.completed/);
    assert.equal(entries.at(-1).outcome, 'proxy_error');
  } finally {
    await close(server);
  }
});

test('proxy serializes translated events as SSE for streamed requests', async () => {
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: mockFetch(new Response(sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', 'data: [DONE]\n\n'])))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(text, /event: response\.output_text\.delta/);
    assert.match(text, /event: response\.completed/);
  } finally {
    await close(server);
  }
});

test('streamed Responses request includes usage options and completes with mapped usage', async () => {
  let chatRequest;
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', includeStreamUsage: true, log() {},
    fetchImpl: async (_url, init) => {
      chatRequest = JSON.parse(init.body);
      return new Response(sse([
        'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
        'data: [DONE]\n\n'
      ]));
    }
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    const completed = JSON.parse(text.match(/event: response\.completed\ndata: (.+)\n\n/)[1]);
    assert.deepEqual(chatRequest.stream_options, { include_usage: true });
    assert.deepEqual(completed.response.usage, { input_tokens: 7, output_tokens: 3, total_tokens: 10 });
  } finally {
    await close(server);
  }
});

test('streamed upstream requests omit usage options by default', async () => {
  let chatRequest;
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: async (_url, init) => {
      chatRequest = JSON.parse(init.body);
      return new Response(sse([
        'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
        'data: [DONE]\n\n'
      ]));
    }
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    assert.equal(response.status, 200);
    await response.text();
    assert.equal(Object.hasOwn(chatRequest, 'stream_options'), false);
  } finally {
    await close(server);
  }
});

test('Responses completion omits usage when upstream supplies none', async () => {
  const events = await collect(chatSseToResponseEvents(
    sse(['data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n', 'data: [DONE]\n\n']),
    'resp_1', 'm'
  ));
  assert.equal(Object.hasOwn(events.at(-1).response, 'usage'), false);
});

test('timeout ends an abort-ignoring stalled upstream stream without completing', { timeout: 100 }, async () => {
  const logs = [];
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', requestTimeoutMs: 10, log(entry) { logs.push(entry); },
    fetchImpl: async () => new Response(Readable.from((async function* () {
      yield 'data: {"choices":[{"delta":{"content":"first"}}]}\n\n';
      await new Promise(() => {});
    })()))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    assert.equal(logs.at(-1)?.outcome, 'timeout');
    assert.equal((text.match(/event: error/g) ?? []).length, 1);
    assert.match(text, /event: error\ndata: .*"code":"timeout"/);
    assert.doesNotMatch(text, /event: response\.completed/);
  } finally {
    await close(server);
  }
});

test('request parsing errors use the caller native error body shape', async () => {
  const server = createProxyServer({
    fetchImpl: mockFetch(), apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {}
  });
  await listen(server);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [path, body, status, expectedType] of [
      ['/v1/messages', '{', 400, 'anthropic'],
      ['/v1/responses', '{', 400, 'openai'],
      ['/v1/messages', 'x'.repeat(10 * 1024 * 1024 + 1), 413, 'anthropic'],
      ['/v1/responses', 'x'.repeat(10 * 1024 * 1024 + 1), 413, 'openai']
    ]) {
      const response = await fetch(`${base}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body
      });
      const result = await response.json();
      assert.equal(response.status, status);
      if (expectedType === 'anthropic') {
        assert.equal(result.type, 'error');
        assert.equal(result.error.type, 'invalid_request_error');
      } else {
        assert.equal(result.error.type, 'invalid_request_error');
      }
    }
  } finally {
    await close(server);
  }
});

function pendingFetchUntilAbort(_url, init) {
  return new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
  });
}

test('client disconnect aborts the pending upstream request', async () => {
  let upstreamSignal;
  let signalReady;
  let signalAborted;
  const ready = new Promise((resolve) => { signalReady = resolve; });
  const aborted = new Promise((resolve) => { signalAborted = resolve; });
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: (_url, init) => {
      upstreamSignal = init.signal;
      init.signal.addEventListener('abort', signalAborted, { once: true });
      signalReady();
      return pendingFetchUntilAbort(_url, init);
    }
  });
  await listen(server);
  try {
    const { request } = await import('node:http');
    const client = request({
      host: '127.0.0.1', port: server.address().port, path: '/v1/responses', method: 'POST',
      headers: { 'content-type': 'application/json' }
    });
    client.on('error', () => {});
    client.end(JSON.stringify({ model: 'm', input: 'Hi' }));
    await ready;
    client.destroy();
    await aborted;
    assert.equal(upstreamSignal.aborted, true);
  } finally {
    await close(server);
  }
});

test('client disconnect prevents further writes from an abort-ignoring upstream stream', async () => {
  let releaseUpstream;
  let upstreamAborted;
  let upstreamYieldedAfterAbort;
  const release = new Promise((resolve) => { releaseUpstream = resolve; });
  const aborted = new Promise((resolve) => { upstreamAborted = resolve; });
  const yieldedAfterAbort = new Promise((resolve) => { upstreamYieldedAfterAbort = resolve; });
  const outputOperations = [];
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: async (_url, init) => {
      init.signal.addEventListener('abort', upstreamAborted, { once: true });
      return new Response(Readable.from((async function* () {
        yield 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n';
        await release;
        upstreamYieldedAfterAbort();
        yield 'data: {"choices":[{"delta":{"content":" again"}}]}\n\n';
        yield 'data: [DONE]\n\n';
      })()));
    }
  });
  server.on('request', (_request, response) => {
    const write = response.write.bind(response);
    const end = response.end.bind(response);
    response.write = (chunk, ...args) => {
      outputOperations.push({ type: 'write', chunk: String(chunk) });
      return write(chunk, ...args);
    };
    response.end = (chunk, ...args) => {
      outputOperations.push({ type: 'end', chunk: chunk === undefined ? undefined : String(chunk) });
      return end(chunk, ...args);
    };
  });
  await listen(server);
  try {
    const { request } = await import('node:http');
    const firstData = new Promise((resolve) => {
      const client = request({
        host: '127.0.0.1', port: server.address().port, path: '/v1/responses', method: 'POST',
        headers: { 'content-type': 'application/json' }
      }, (response) => response.once('data', () => {
        client.destroy();
        resolve();
      }));
      client.on('error', () => {});
      client.end(JSON.stringify({ model: 'm', input: 'Hi', stream: true }));
    });
    await firstData;
    await aborted;
    const operationsBeforeRelease = outputOperations.length;
    releaseUpstream();
    await yieldedAfterAbort;
    assert.equal(outputOperations.length, operationsBeforeRelease);
  } finally {
    releaseUpstream();
    await close(server);
  }
});

test('upstream deadline returns OpenAI 504 error before response headers', async () => {
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', requestTimeoutMs: 10, log() {},
    fetchImpl: pendingFetchUntilAbort
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi' })
    });
    assert.equal(response.status, 504);
    assert.equal((await response.json()).error.code, 'timeout');
  } finally {
    await close(server);
  }
});

test('upstream deadline emits an SSE error after a streamed response begins', async () => {
  const server = createProxyServer({
    apiKey: 'test', upstreamBaseUrl: 'https://upstream.test/v1', requestTimeoutMs: 10, log() {},
    fetchImpl: async (_url, init) => new Response(Readable.from((async function* () {
      yield 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n';
      await new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    })()))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/responses`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', input: 'Hi', stream: true })
    });
    const text = await response.text();
    assert.match(text, /event: error/);
    assert.match(text, /"code":"timeout"/);
    assert.doesNotMatch(text, /event: response\.completed/);
  } finally {
    await close(server);
  }
});
