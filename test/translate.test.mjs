import test from 'node:test';
import assert from 'node:assert/strict';
import { openAiError, responsesRequestToChat } from '../src/translate.mjs';

test('converts developer text, image input, and function tools', () => {
  const chat = responsesRequestToChat({
    model: 'gpt-5.6-terra-dzus',
    stream: true,
    input: [
      { role: 'developer', content: 'Be concise.' },
      {
        role: 'user',
        content: [
          { type: 'input_text', text: 'Describe image' },
          { type: 'input_image', image_url: 'https://example.test/a.png' }
        ]
      }
    ],
    tools: [
      {
        type: 'function',
        name: 'read_file',
        description: 'Read',
        parameters: { type: 'object' }
      }
    ]
  });

  assert.equal(chat.model, 'gpt-5.6-terra-dzus');
  assert.equal(chat.messages[0].role, 'developer');
  assert.deepEqual(chat.messages[1].content[1], {
    type: 'image_url',
    image_url: { url: 'https://example.test/a.png' }
  });
  assert.equal(chat.tools[0].function.name, 'read_file');
});

test('converts a function call and its output into Chat Completions continuation messages', () => {
  const chat = responsesRequestToChat({
    model: 'm',
    max_output_tokens: 123,
    input: [
      { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{"path":"a.txt"}' },
      { type: 'function_call_output', call_id: 'call_1', output: 'ok' }
    ]
  });

  assert.equal(chat.max_tokens, 123);
  assert.deepEqual(chat.messages, [
    {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: 'call_1',
        type: 'function',
        function: { name: 'read_file', arguments: '{"path":"a.txt"}' }
      }]
    },
    { role: 'tool', tool_call_id: 'call_1', content: 'ok' }
  ]);
});

test('rejects missing and non-string function_call continuation fields with an OpenAI-style 400', () => {
  for (const { field, value } of [
    { field: 'call_id', value: undefined },
    { field: 'call_id', value: 1 },
    { field: 'name', value: undefined },
    { field: 'name', value: 1 },
    { field: 'arguments', value: undefined },
    { field: 'arguments', value: {} }
  ]) {
    const item = { type: 'function_call', call_id: 'call_1', name: 'read_file', arguments: '{}' };
    item[field] = value;
    expectCompatibilityError(
      () => responsesRequestToChat({ model: 'm', input: [item] }),
      `Invalid Responses function_call ${field}: expected a string.`
    );
  }
});

test('rejects missing and non-string function_call_output continuation fields with an OpenAI-style 400', () => {
  for (const { field, value } of [
    { field: 'call_id', value: undefined },
    { field: 'call_id', value: 1 },
    { field: 'output', value: undefined },
    { field: 'output', value: {} }
  ]) {
    const item = { type: 'function_call_output', call_id: 'call_1', output: 'ok' };
    item[field] = value;
    expectCompatibilityError(
      () => responsesRequestToChat({ model: 'm', input: [item] }),
      `Invalid Responses function_call_output ${field}: expected a string.`
    );
  }
});

function expectCompatibilityError(action, message) {
  assert.throws(action, (error) => {
    assert.equal(error.status, 400);
    assert.deepEqual(error.body, {
      error: {
        message,
        type: 'invalid_request_error',
        code: 'unsupported_input'
      }
    });
    return true;
  });
}

test('rejects unsupported content types with an OpenAI-style 400 error', () => {
  expectCompatibilityError(
    () => responsesRequestToChat({
      model: 'm',
      input: [{ role: 'user', content: [{ type: 'input_audio' }] }]
    }),
    'Unsupported Responses content type: input_audio.'
  );
});

test('rejects unsupported tools rather than silently discarding them', () => {
  expectCompatibilityError(
    () => responsesRequestToChat({
      model: 'm',
      input: 'hello',
      tools: [{ type: 'web_search' }]
    }),
    'Unsupported Responses tool type: web_search.'
  );
});

test('ignores Codex additional_tools input metadata', () => {
  const chat = responsesRequestToChat({
    model: 'm',
    input: [
      { type: 'additional_tools', tools: [] },
      { role: 'user', content: 'hello' }
    ]
  });

  assert.deepEqual(chat.messages, [{ role: 'user', content: 'hello' }]);
});

test('converts Codex message input items', () => {
  const chat = responsesRequestToChat({
    model: 'm',
    input: [{
      type: 'message',
      role: 'developer',
      content: [{ type: 'input_text', text: 'Be concise.' }]
    }]
  });

  assert.deepEqual(chat.messages, [{
    role: 'developer',
    content: [{ type: 'text', text: 'Be concise.' }]
  }]);
});

test('converts assistant history messages from Codex input', () => {
  const chat = responsesRequestToChat({
    model: 'm',
    input: [
      { role: 'assistant', content: 'Ready.' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Previous answer.' }]
      },
      { role: 'user', content: 'Continue.' }
    ]
  });

  assert.deepEqual(chat.messages, [
    { role: 'assistant', content: 'Ready.' },
    { role: 'assistant', content: 'Previous answer.' },
    { role: 'user', content: 'Continue.' }
  ]);
});

test('rejects unsupported top-level input items', () => {
  expectCompatibilityError(
    () => responsesRequestToChat({
      model: 'm',
      input: [{ type: 'reasoning' }]
    }),
    'Unsupported Responses input item type: reasoning.'
  );
});

test('rejects invalid message roles', () => {
  expectCompatibilityError(
    () => responsesRequestToChat({
      model: 'm',
      input: [{ role: 'tool', content: 'not allowed' }]
    }),
    'Unsupported Responses message role: tool.'
  );
});

test('creates OpenAI-style error payloads', () => {
  assert.deepEqual(openAiError(400, 'Bad input', 'unsupported_input'), {
    status: 400,
    body: {
      error: {
        message: 'Bad input',
        type: 'invalid_request_error',
        code: 'unsupported_input'
      }
    }
  });
});
