import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import {
  anthropicError,
  anthropicRequestToChat,
  chatCompletionToAnthropicMessage,
  chatSseToAnthropicEvents
} from './anthropic.mjs';
import {
  chatMessageToResponseOutput,
  openAiError,
  responsesRequestToChat
} from './translate.mjs';

const MAX_REQUEST_BYTES = 10 * 1024 * 1024;

export function createProxyServer({
  fetchImpl = globalThis.fetch,
  apiKey,
  upstreamBaseUrl,
  upstreamChatCompletionsUrl,
  log = () => {}
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function.');

  return createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    let status = 500;
    try {
      if (request.method === 'GET' && pathname === '/health') {
        status = 200;
        return json(response, status, { status: 'ok' });
      }
      if (request.method === 'GET' && pathname === '/v1/models') {
        status = 200;
        return json(response, status, { object: 'list', data: [], models: [] });
      }
      if (request.method === 'POST' && pathname === '/v1/messages') {
        const body = await readJson(request);
        const chatRequest = anthropicRequestToChat(body);
        const upstream = await fetchImpl(chatCompletionsUrl(upstreamBaseUrl, upstreamChatCompletionsUrl), {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
            accept: chatRequest.stream ? 'text/event-stream' : 'application/json'
          },
          body: JSON.stringify(chatRequest)
        });

        if (!upstream.ok) {
          status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
          return json(response, status, anthropicError('Upstream request failed'));
        }

        const messageId = `msg_${randomUUID().replaceAll('-', '')}`;
        if (chatRequest.stream) {
          status = 200;
          response.writeHead(status, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache',
            connection: 'keep-alive'
          });
          for await (const event of chatSseToAnthropicEvents(upstream.body, messageId, chatRequest.model)) {
            response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
          }
          response.end();
          return;
        }

        const completion = await upstream.json();
        status = 200;
        return json(response, status, chatCompletionToAnthropicMessage(completion, messageId, chatRequest.model));
      }
      if (request.method !== 'POST' || pathname !== '/v1/responses') {
        status = 404;
        return json(response, status, errorBody('Not found', 'not_found'));
      }

      const body = await readJson(request);
      const chatRequest = responsesRequestToChat(body);
      const upstream = await fetchImpl(chatCompletionsUrl(upstreamBaseUrl, upstreamChatCompletionsUrl), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
          accept: chatRequest.stream ? 'text/event-stream' : 'application/json'
        },
        body: JSON.stringify(chatRequest)
      });

      if (!upstream.ok) {
        status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
        return json(response, status, errorBody('Upstream request failed', 'upstream_error'));
      }

      const responseId = `resp_${randomUUID().replaceAll('-', '')}`;
      if (chatRequest.stream) {
        status = 200;
        response.writeHead(status, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive'
        });
        for await (const event of chatSseToResponseEvents(upstream.body, responseId, chatRequest.model)) {
          response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        response.end();
        return;
      }

      const completion = await upstream.json();
      const output = chatMessageToResponseOutput(completion.choices?.[0]?.message ?? {}, responseId, chatRequest.model);
      status = 200;
      return json(response, status, responseObject(responseId, chatRequest.model, output));
    } catch (error) {
      if (response.headersSent) {
        status = 502;
        const body = pathname === '/v1/messages'
          ? anthropicError('Upstream stream failed')
          : errorBody('Upstream stream failed', 'upstream_stream_error');
        response.write(`event: error\ndata: ${JSON.stringify(body)}\n\n`);
        response.end();
        return;
      }
      status = error.status ?? (error instanceof SyntaxError ? 400 : 500);
      const body = error.body ?? errorBody(
        error instanceof SyntaxError ? 'Invalid JSON request body' : 'Internal proxy error',
        error instanceof SyntaxError ? 'invalid_json' : 'proxy_error'
      );
      return json(response, status, body);
    } finally {
      // Deliberately excludes headers and bodies because they may contain credentials or sensitive data.
      log({ method: request.method, path: pathname, status });
    }
  });
}

export async function* chatSseToResponseEvents(readable, responseId, model) {
  if (!readable) throw new Error('Upstream stream has no body.');

  const decoder = new TextDecoder();
  let buffer = '';
  let textItem;
  const toolItems = new Map();
  let completed = false;

  yield { type: 'response.created', response: responseObject(responseId, model, [], 'in_progress') };

  for await (const chunk of readable) {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let boundary;
    while ((boundary = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const separator = buffer.match(/\r?\n\r?\n/)[0];
      const frame = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + separator.length);
      const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
      if (!data) continue;
      if (data === '[DONE]') {
        for (const [index, item] of toolItems) {
          yield outputItemDone(item, toolOutputIndex(textItem, toolItems, index));
        }
        if (textItem) yield outputItemDone(textItem, 0);
        yield { type: 'response.completed', response: responseObject(responseId, model, responseOutput(textItem, toolItems)) };
        completed = true;
        return;
      }

      let payload;
      try {
        payload = JSON.parse(data);
      } catch {
        throw new Error('Malformed upstream SSE JSON frame.');
      }
      const delta = payload.choices?.[0]?.delta ?? {};
      if (delta.content) {
        if (!textItem) {
          textItem = messageItem(responseId);
          yield { type: 'response.output_item.added', output_index: 0, item: textItem };
          yield { type: 'response.content_part.added', output_index: 0, content_index: 0, item_id: textItem.id, part: { type: 'output_text', text: '', annotations: [] } };
        }
        textItem.content[0].text += delta.content;
        yield { type: 'response.output_text.delta', output_index: 0, content_index: 0, item_id: textItem.id, delta: delta.content };
      }
      for (const call of delta.tool_calls ?? []) {
        const index = call.index ?? 0;
        let item = toolItems.get(index);
        if (!item) {
          item = functionCallItem(call, responseId, model);
          toolItems.set(index, item);
          yield { type: 'response.output_item.added', output_index: toolOutputIndex(textItem, toolItems, index), item };
        }
        // The item ID is public once output_item.added has been emitted; late Chat IDs must not change it.
        if (call.function?.name) item.name = call.function.name;
        const argumentsDelta = call.function?.arguments;
        if (argumentsDelta) {
          item.arguments += argumentsDelta;
          yield { type: 'response.function_call_arguments.delta', output_index: toolOutputIndex(textItem, toolItems, index), item_id: item.id, delta: argumentsDelta };
        }
      }
    }
  }

  if (!completed) {
    throw new Error('Upstream SSE stream ended before [DONE].');
  }
}

function responseOutput(textItem, toolItems) {
  return [...(textItem ? [textItem] : []), ...toolItems.values()];
}

function toolOutputIndex(textItem, toolItems, rawToolIndex) {
  let compactToolIndex = 0;
  for (const index of toolItems.keys()) {
    if (index === rawToolIndex) break;
    compactToolIndex += 1;
  }
  return (textItem ? 1 : 0) + compactToolIndex;
}

function outputItemDone(item, index) {
  return { type: 'response.output_item.done', output_index: index, item: { ...item, status: 'completed' } };
}

function messageItem(responseId) {
  return { id: `msg_${responseId}`, type: 'message', status: 'in_progress', role: 'assistant', content: [{ type: 'output_text', text: '', annotations: [] }] };
}

function functionCallItem(call, responseId, model) {
  const id = call.id ?? `call_${responseId}_${call.index ?? 0}`;
  return { id, type: 'function_call', status: 'in_progress', call_id: id, name: call.function?.name ?? '', arguments: '', model };
}

function responseObject(id, model, output, status = 'completed') {
  return { id, object: 'response', created_at: Math.floor(Date.now() / 1000), model, status, output };
}

function chatCompletionsUrl(baseUrl, exactUrl) {
  if (exactUrl) return String(exactUrl);
  return `${String(baseUrl ?? '').replace(/\/+$/, '')}/chat/completions`;
}

function errorBody(message, code) {
  return openAiError(0, message, code).body;
}

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) {
      const { status, body } = openAiError(413, 'Request body is too large.', 'request_too_large');
      const error = new Error(body.error.message);
      error.status = status;
      error.body = body;
      throw error;
    }
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
