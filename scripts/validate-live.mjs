const apiKey = process.env.IBMICA_API_KEY;
if (!apiKey) throw new Error('IBMICA_API_KEY is not set.');

const model = process.env.MODEL ?? 'gpt-5.6-terra-dzus';
const baseUrl = (process.env.IBMICA_BASE_URL ?? 'https://api.nextgen-beta.ica.ibm.com/ica/v1').replace(/\/+$/, '');
const chatCompletionsUrl = process.env.IBMICA_CHAT_COMPLETIONS_URL ?? `${baseUrl}/chat/completions`;
const port = parsePort(process.env.PORT ?? '8787');
const request = {
  model,
  messages: [{ role: 'user', content: 'Reply exactly OK.' }],
  max_tokens: 8
};

try {
  const direct = await fetch(chatCompletionsUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json'
    },
    body: JSON.stringify(request)
  });
  if (!direct.ok) throw new Error(`Direct Chat Completions failed with HTTP ${direct.status}.`);

  const directText = completionText(await direct.json());
  if (!directText) throw new Error('Direct Chat Completions returned no text.');
  console.log(`Direct Chat Completions: HTTP ${direct.status}; text length ${directText.length}.`);

  const proxied = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      input: 'Reply exactly OK.',
      max_output_tokens: 8
    })
  });
  if (!proxied.ok) throw new Error(`Proxied Responses failed with HTTP ${proxied.status}.`);

  const proxiedText = responseText(await proxied.json());
  if (!proxiedText.includes('OK')) throw new Error('Proxied Responses text did not include OK.');
  console.log(`Proxied Responses: HTTP ${proxied.status}; text length ${proxiedText.length}.`);

  const anthropic = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'Reply exactly OK.' }],
      max_tokens: 8
    })
  });
  if (!anthropic.ok) throw new Error(`Proxied Anthropic Messages failed with HTTP ${anthropic.status}.`);

  const anthropicText = messageText(await anthropic.json());
  if (!anthropicText.includes('OK')) throw new Error('Proxied Anthropic Messages text did not include OK.');
  console.log(`Proxied Anthropic Messages: HTTP ${anthropic.status}; text length ${anthropicText.length}.`);

  const anthropicToolContinuation = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call_1', name: 'noop', input: { value: 'OK' } }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: 'OK' }] },
        { role: 'user', content: 'Reply exactly OK.' }
      ],
      max_tokens: 8
    })
  });
  if (!anthropicToolContinuation.ok) throw new Error(`Proxied Anthropic tool continuation failed with HTTP ${anthropicToolContinuation.status}.`);

  const anthropicToolMessage = await anthropicToolContinuation.json();
  if (anthropicToolMessage?.type !== 'message' || anthropicToolMessage?.role !== 'assistant') {
    throw new Error('Proxied Anthropic tool continuation returned an invalid response.');
  }
  console.log(`Proxied Anthropic tool continuation: HTTP ${anthropicToolContinuation.status}.`);
} catch (error) {
  console.error(`Live validation failed: ${safeErrorMessage(error)}`);
  process.exitCode = 1;
}

function completionText(body) {
  return body?.choices?.[0]?.message?.content ?? '';
}

function responseText(body) {
  return (body?.output ?? [])
    .filter((item) => item?.type === 'message')
    .flatMap((item) => item.content ?? [])
    .filter((part) => part?.type === 'output_text')
    .map((part) => part.text ?? '')
    .join('');
}

function messageText(body) {
  return (body?.content ?? [])
    .filter((part) => part?.type === 'text')
    .map((part) => part.text ?? '')
    .join('');
}

function parsePort(value) {
  if (!/^\d+$/.test(value)) throw new Error('PORT must be an integer between 1 and 65535.');
  const port = Number(value);
  if (port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535.');
  return port;
}

function safeErrorMessage(error) {
  if (error instanceof Error && /^(Direct Chat Completions|Proxied Responses|PORT|IBMICA_API_KEY)/.test(error.message)) {
    return error.message;
  }
  return 'unexpected local validation error.';
}
