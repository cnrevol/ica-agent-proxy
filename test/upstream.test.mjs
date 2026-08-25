import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_IBMICA_API_PATH,
  DEFAULT_IBMICA_BASE_URL,
  DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH,
  chatCompletionsUrl,
  resolveUpstreamConfig
} from '../src/upstream.mjs';

test('resolves default servicesessentials upstream URLs from shared path definitions', () => {
  const config = resolveUpstreamConfig({ IBMICA_API_KEY: 'secret' });

  assert.equal(DEFAULT_IBMICA_BASE_URL, 'https://api.servicesessentials.ibm.com');
  assert.equal(DEFAULT_IBMICA_API_PATH, '/v1');
  assert.equal(DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH, '/chat-models/chat/completions');
  assert.deepEqual(config, {
    apiKey: 'secret',
    upstreamBaseUrl: 'https://api.servicesessentials.ibm.com/v1',
    upstreamChatCompletionsUrl: 'https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions'
  });
});

test('resolves custom upstream service URL and API path without duplicate separators', () => {
  const config = resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_BASE_URL: 'https://gateway.test/root/',
    IBMICA_API_PATH: '/ica/v1/'
  });

  assert.equal(config.upstreamBaseUrl, 'https://gateway.test/root/ica/v1');
  assert.equal(chatCompletionsUrl(config), 'https://gateway.test/root/ica/v1/chat-models/chat/completions');
});

test('does not append API path when the base URL already ends with it', () => {
  const config = resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_BASE_URL: 'https://gateway.test/v1'
  });

  assert.equal(config.upstreamBaseUrl, 'https://gateway.test/v1');
  assert.equal(chatCompletionsUrl(config), 'https://gateway.test/v1/chat-models/chat/completions');
});

test('uses exact chat completions URL when provided', () => {
  const config = resolveUpstreamConfig({
    IBMICA_API_KEY: 'secret',
    IBMICA_BASE_URL: 'https://gateway.test',
    IBMICA_CHAT_COMPLETIONS_URL: 'https://gateway.test/custom/chat/completions'
  });

  assert.equal(chatCompletionsUrl(config), 'https://gateway.test/custom/chat/completions');
});

test('requires IBMICA_API_KEY', () => {
  assert.throws(
    () => resolveUpstreamConfig({}),
    /IBMICA_API_KEY is not set/
  );
});
