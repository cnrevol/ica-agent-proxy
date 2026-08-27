import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chatCompletionsUrl,
  resolveUpstreamConfig
} from '../src/upstream.mjs';

test('resolves the default upstream request timeout', () => {
  assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' }).requestTimeoutMs, 120000);
});

test('resolves a supplied positive integer upstream request timeout', () => {
  assert.equal(resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_REQUEST_TIMEOUT_MS: '2500'
  }).requestTimeoutMs, 2500);
});

test('rejects invalid upstream request timeout values', () => {
  for (const value of ['', '0', '-1', '1.5', 'abc']) {
    assert.throws(() => resolveUpstreamConfig({
      IBMICA_API_KEY: 'secret', IBMICA_REQUEST_TIMEOUT_MS: value
    }), /IBMICA_REQUEST_TIMEOUT_MS/);
  }
});

test('disables stream usage requests by default', () => {
  assert.equal(resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' }).includeStreamUsage, false);
});

test('enables stream usage requests only with an explicit true value', () => {
  assert.equal(resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_INCLUDE_STREAM_USAGE: 'true'
  }).includeStreamUsage, true);
  assert.equal(resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_INCLUDE_STREAM_USAGE: '1'
  }).includeStreamUsage, true);
});

test('accepts false-like stream usage request values', () => {
  for (const value of ['false', '0', '']) {
    assert.equal(resolveUpstreamConfig({
      IBMICA_API_KEY: 'secret',
      IBMICA_INCLUDE_STREAM_USAGE: value
    }).includeStreamUsage, false);
  }
});

test('rejects invalid stream usage request values', () => {
  assert.throws(() => resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_INCLUDE_STREAM_USAGE: 'yes'
  }), /IBMICA_INCLUDE_STREAM_USAGE/);
});

test('builds the default Services Essentials Chat Completions endpoint', () => {
  const config = resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' });

  assert.equal(
    chatCompletionsUrl(config),
    'https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions'
  );
});

test('uses the Services Essentials Chat Completions path for a directly injected versioned base URL', () => {
  assert.equal(
    chatCompletionsUrl({ upstreamBaseUrl: 'https://upstream.test/v1' }),
    'https://upstream.test/v1/chat-models/chat/completions'
  );
});

test('does not duplicate an injected versioned base URL API path', () => {
  assert.equal(
    chatCompletionsUrl({
      upstreamBaseUrl: 'https://upstream.test/v1/',
      upstreamApiPath: '/v1',
      upstreamChatCompletionsPath: '/chat-models/chat/completions'
    }),
    'https://upstream.test/v1/chat-models/chat/completions'
  );
});

test('uses an exact Chat Completions URL instead of composed endpoint settings', () => {
  const config = resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_BASE_URL: 'https://ignored.example',
    IBMICA_API_PATH: '/ignored-api',
    IBMICA_CHAT_COMPLETIONS_PATH: '/ignored-chat',
    IBMICA_CHAT_COMPLETIONS_URL: 'https://gateway.example/custom/completions'
  });

  assert.equal(chatCompletionsUrl(config), 'https://gateway.example/custom/completions');
});
