import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { createProxyServer } from '../src/server.mjs';
import { anthropicRequestToChat } from '../src/anthropic.mjs';

function listen(server, host = '127.0.0.1') {
  return new Promise((resolve) => server.listen(0, host, resolve));
}

function close(server) {
  return new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

test('anthropic messages proxy posts chat completions and returns a message', async () => {
  const calls = [];
  const server = createProxyServer({
    apiKey: 'secret',
    upstreamBaseUrl: 'https://upstream.test/v1',
    log() {},
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Hello from chat' } }],
        usage: { prompt_tokens: 11, completion_tokens: 3 }
      }), { status: 200 });
    }
  });

  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'gpt-5.6-terra-dzus',
        system: 'Be concise.',
        max_tokens: 128,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }]
      })
    });

    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(calls.length, 1);
    const chatRequest = JSON.parse(calls[0].init.body);
    assert.equal(calls[0].url, 'https://upstream.test/v1/chat-models/chat/completions');
    assert.equal(calls[0].init.headers.authorization, 'Bearer secret');
    assert.deepEqual(chatRequest, {
      model: 'gpt-5.6-terra-dzus',
      stream: false,
      messages: [
        { role: 'system', content: 'Be concise.' },
        { role: 'user', content: 'Hi' }
      ],
      max_tokens: 128
    });
    assert.equal(result.type, 'message');
    assert.equal(result.role, 'assistant');
    assert.deepEqual(result.content, [{ type: 'text', text: 'Hello from chat' }]);
    assert.deepEqual(result.usage, { input_tokens: 11, output_tokens: 3 });
  } finally {
    await close(server);
  }
});

test('anthropic messages proxy preserves tool history as native chat messages', async () => {
  const calls = [];
  const server = createProxyServer({
    apiKey: 'secret',
    upstreamBaseUrl: 'https://upstream.test/v1',
    log() {},
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: null,
            tool_calls: [{
              id: 'call_1',
              type: 'function',
              function: { name: 'read_file', arguments: '{"path":"a.txt"}' }
            }]
          }
        }]
      }), { status: 200 });
    }
  });

  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.6-terra-dzus',
        max_tokens: 128,
        tools: [{ name: 'read_file', description: 'Read file', input_schema: { type: 'object' } }],
        messages: [
          { role: 'assistant', content: [{ type: 'tool_use', id: 'call_0', name: 'read_file', input: { path: 'a.txt' } }] },
          { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_0', content: 'ok' }] }
        ]
      })
    });

    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(calls.length, 1);
    const chatRequest = JSON.parse(calls[0].init.body);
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
    assert.deepEqual(chatRequest.tools, [{
      type: 'function',
      function: { name: 'read_file', description: 'Read file', parameters: { type: 'object' } }
    }]);
    assert.deepEqual(result.content, [{
      type: 'tool_use',
      id: 'call_1',
      name: 'read_file',
      input: { path: 'a.txt' }
    }]);
    assert.equal(result.stop_reason, 'tool_use');
  } finally {
    await close(server);
  }
});

test('anthropic messages route rejects malformed request and message structures', async () => {
  const server = createProxyServer({
    apiKey: 'secret', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: async () => { throw new Error('Malformed request must not reach upstream.'); }
  });
  await listen(server);
  try {
    for (const body of [
      { model: 'm', messages: {} },
      { model: 'm', messages: [null] },
      { model: 'm', messages: [{ role: 'user', content: {} }] }
    ]) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
      });
      const result = await response.json();
      assert.equal(response.status, 400);
      assert.equal(result.type, 'error');
      assert.equal(result.error.type, 'invalid_request_error');
    }
  } finally {
    await close(server);
  }
});

test('anthropic conversion preserves assistant text and multiple tool uses', () => {
  const chatRequest = anthropicRequestToChat({
    model: 'gpt-5.6-terra-dzus',
    messages: [{
      role: 'assistant',
      content: [
        { type: 'text', text: 'I will inspect both files.' },
        { type: 'tool_use', id: 'call_0', name: 'read_file', input: { path: 'a.txt' } },
        { type: 'tool_use', id: 'call_1', name: 'read_file', input: { path: 'b.txt' } }
      ]
    }]
  });

  assert.deepEqual(chatRequest.messages, [{
    role: 'assistant',
    content: 'I will inspect both files.',
    tool_calls: [
      { id: 'call_0', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } },
      { id: 'call_1', type: 'function', function: { name: 'read_file', arguments: '{"path":"b.txt"}' } }
    ]
  }]);
});

test('anthropic conversion preserves user text and multiple tool results', () => {
  const chatRequest = anthropicRequestToChat({
    model: 'gpt-5.6-terra-dzus',
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: 'Both files were read.' },
        { type: 'tool_result', tool_use_id: 'call_0', content: [{ type: 'text', text: 'a contents' }] },
        { type: 'tool_result', tool_use_id: 'call_1', content: 'b contents' }
      ]
    }]
  });

  assert.deepEqual(chatRequest.messages, [
    { role: 'user', content: 'Both files were read.' },
    { role: 'tool', tool_call_id: 'call_0', content: 'a contents' },
    { role: 'tool', tool_call_id: 'call_1', content: 'b contents' }
  ]);
});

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

test('anthropic conversion rejects malformed tool results', () => {
  for (const content of [
    [{ type: 'tool_result', content: 'ok' }],
    [{ type: 'tool_result', tool_use_id: 'call_0', content: [{ type: 'image', source: {} }] }]
  ]) {
    assert.throws(
      () => anthropicRequestToChat({ model: 'gpt-5.6-terra-dzus', messages: [{ role: 'user', content }] }),
      (error) => error.status === 400 && error.body?.error?.type === 'invalid_request_error'
    );
  }
});

test('anthropic conversion rejects every unsupported or malformed message content block', () => {
  for (const content of [
    [{ type: 'text', text: 'valid' }, { type: 'image', source: {} }],
    [{ type: 'text', text: 'valid' }, { type: 'thinking', thinking: 'reasoning' }],
    [{ type: 'text', text: 'valid' }, { type: 'unknown' }],
    [{ type: 'text', text: 'valid' }, null],
    [{ type: 'text' }],
    [{ type: 'tool_use', id: 'call_0', input: {} }],
    [{ type: 'tool_result', tool_use_id: 'call_0' }]
  ]) {
    assert.throws(
      () => anthropicRequestToChat({ model: 'gpt-5.6-terra-dzus', messages: [{ role: 'user', content }] }),
      (error) => error.status === 400 && error.body?.error?.type === 'invalid_request_error'
    );
  }
});

test('anthropic messages proxy streams chat completion deltas as anthropic events', async () => {
  const server = createProxyServer({
    apiKey: 'secret',
    upstreamBaseUrl: 'https://upstream.test/v1',
    log() {},
    fetchImpl: async () => new Response(Readable.from([
      'data: {"choices":[{"delta":{"content":"He"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"llo"}}]}\n\n',
      'data: [DONE]\n\n'
    ]))
  });

  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.6-terra-dzus',
        max_tokens: 128,
        stream: true,
        messages: [{ role: 'user', content: 'Hi' }]
      })
    });

    const text = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.match(text, /event: message_start/);
    assert.match(text, /event: content_block_delta/);
    assert.match(text, /"text":"He"/);
    assert.match(text, /"text":"llo"/);
    assert.match(text, /event: message_stop/);
  } finally {
    await close(server);
  }
});

test('streamed Anthropic request includes usage options and reports final output usage', async () => {
  let chatRequest;
  const server = createProxyServer({
    apiKey: 'secret', upstreamBaseUrl: 'https://upstream.test/v1', includeStreamUsage: true, log() {},
    fetchImpl: async (_url, init) => {
      chatRequest = JSON.parse(init.body);
      return new Response(Readable.from([
        'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":7,"completion_tokens":3}}\n\n',
        'data: [DONE]\n\n'
      ]));
    }
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', max_tokens: 8, stream: true, messages: [{ role: 'user', content: 'Hi' }] })
    });
    const text = await response.text();
    const delta = JSON.parse(text.match(/event: message_delta\ndata: (.+)\n\n/)[1]);
    assert.deepEqual(chatRequest.stream_options, { include_usage: true });
    assert.deepEqual(delta.usage, { output_tokens: 3 });
  } finally {
    await close(server);
  }
});

test('Anthropic stream reports zero output usage when upstream supplies none', async () => {
  const server = createProxyServer({
    apiKey: 'secret', upstreamBaseUrl: 'https://upstream.test/v1', log() {},
    fetchImpl: async () => new Response(Readable.from([
      'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n',
      'data: [DONE]\n\n'
    ]))
  });
  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'm', max_tokens: 8, stream: true, messages: [{ role: 'user', content: 'Hi' }] })
    });
    const text = await response.text();
    const delta = JSON.parse(text.match(/event: message_delta\ndata: (.+)\n\n/)[1]);
    assert.deepEqual(delta.usage, { output_tokens: 0 });
  } finally {
    await close(server);
  }
});

test('anthropic messages proxy can use an exact chat completions URL', async () => {
  const calls = [];
  const server = createProxyServer({
    apiKey: 'secret',
    upstreamBaseUrl: 'https://unused.test/v1',
    upstreamChatCompletionsUrl: 'https://gateway.test/custom/chat/completions',
    log() {},
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    }
  });

  await listen(server);
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-5.6-terra-dzus',
        max_tokens: 8,
        messages: [{ role: 'user', content: 'Hi' }]
      })
    });

    assert.equal(response.status, 200);
    assert.equal(calls[0].url, 'https://gateway.test/custom/chat/completions');
  } finally {
    await close(server);
  }
});
