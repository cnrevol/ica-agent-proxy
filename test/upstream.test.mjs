import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveUpstreamConfig } from '../src/upstream.mjs';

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
