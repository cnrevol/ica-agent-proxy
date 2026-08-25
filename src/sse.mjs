export async function* sseDataPayloads(readable) {
  if (!readable) throw new Error('Upstream stream has no body.');

  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of readable) {
    buffer += typeof chunk === 'string'
      ? decoder.decode() + chunk
      : decoder.decode(chunk, { stream: true });
    yield* framesFromBuffer(() => buffer, (next) => { buffer = next; });
  }
  buffer += decoder.decode();
  yield* framesFromBuffer(() => buffer, (next) => { buffer = next; });
}

function* framesFromBuffer(getBuffer, setBuffer) {
  let boundary;
  while ((boundary = getBuffer().search(/\r?\n\r?\n/)) !== -1) {
    const buffer = getBuffer();
    const separator = buffer.match(/\r?\n\r?\n/)[0];
    const frame = buffer.slice(0, boundary);
    setBuffer(buffer.slice(boundary + separator.length));

    const data = frame
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data) yield data;
  }
}
