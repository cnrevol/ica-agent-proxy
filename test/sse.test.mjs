import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { sseDataPayloads } from '../src/sse.mjs';

async function collect(iterable) {
  const result = [];
  for await (const item of iterable) result.push(item);
  return result;
}

test('yields multi-line data while ignoring comments and non-data fields', async () => {
  assert.deepEqual(await collect(sseDataPayloads(Readable.from([
    ': keepalive\n\n',
    'event: ignored\ndata: first\ndata: second\n\n',
    'data: [DONE]\r\n\r\n'
  ]))), ['first\nsecond', '[DONE]']);
});

test('decodes UTF-8 characters split between byte chunks', async () => {
  const frame = Buffer.from('data: 你\n\n');
  const characterStart = frame.indexOf(Buffer.from('你'));
  assert.deepEqual(
    await collect(sseDataPayloads(Readable.from([
      frame.subarray(0, characterStart + 1),
      frame.subarray(characterStart + 1)
    ]))),
    ['你']
  );
});

test('flushes incomplete byte decoding before a string chunk', async () => {
  const frame = Buffer.from('data: 你\n\n');
  const characterStart = frame.indexOf(Buffer.from('你'));
  assert.deepEqual(
    await collect(sseDataPayloads(Readable.from([
      frame.subarray(0, characterStart + 1),
      'interleaved',
      frame.subarray(characterStart + 1)
    ]))),
    ['�interleaved��']
  );
});

test('does not yield a trailing frame without data', async () => {
  assert.deepEqual(await collect(sseDataPayloads(Readable.from(['event: ignored\n\n']))), []);
});
