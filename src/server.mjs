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
import { sseDataPayloads } from './sse.mjs';
import { chatCompletionsUrl } from './upstream.mjs';

const MAX_REQUEST_BYTES = 10 * 1024 * 1024;

export function createProxyServer({
  fetchImpl = globalThis.fetch,
  apiKey,
  upstreamBaseUrl,
  upstreamApiPath,
  upstreamChatCompletionsPath,
  upstreamChatCompletionsUrl,
  requestTimeoutMs = 120000,
  includeStreamUsage = false,
  log = () => {}
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl must be a function.');

  return createServer(async (request, response) => {
    const startedAt = performance.now();
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    const controller = new AbortController();
    let outcome = 'completed';
    let timeout;
    let status = 500;
    let upstreamStatus;
    let upstreamRequestId;
    const clientAborted = () => {
      if (!response.writableEnded) {
        outcome = 'client_abort';
        controller.abort();
      }
    };
    request.once('aborted', clientAborted);
    response.once('close', clientAborted);
    const clientDisconnected = () => outcome === 'client_abort' || response.destroyed || response.writableEnded;

    try {
      if (request.method === 'GET' && pathname === '/health') {
        status = 200;
        return json(response, status, { status: 'ok' });
      }
      if (request.method === 'GET' && pathname === '/v1/models') {
        status = 200;
        return json(response, status, { object: 'list', data: [], models: [] });
      }
      if (request.method !== 'POST' || !['/v1/messages', '/v1/responses'].includes(pathname)) {
        status = 404;
        return json(response, status, errorBody('Not found', 'not_found'));
      }

      const anthropic = pathname === '/v1/messages';
      const body = await readJson(request, anthropic);
      const translatedRequest = anthropic ? anthropicRequestToChat(body) : responsesRequestToChat(body);
      const chatRequest = {
        ...translatedRequest,
        ...(translatedRequest.stream && includeStreamUsage ? { stream_options: { include_usage: true } } : {})
      };
      timeout = setTimeout(() => {
        outcome = 'timeout';
        controller.abort(new Error('Upstream request timed out.'));
      }, requestTimeoutMs);
      const upstream = await fetchImpl(chatCompletionsUrl({
        upstreamBaseUrl,
        upstreamApiPath,
        upstreamChatCompletionsPath,
        upstreamChatCompletionsUrl
      }), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
          accept: chatRequest.stream ? 'text/event-stream' : 'application/json'
        },
        body: JSON.stringify(chatRequest),
        signal: controller.signal
      });
      upstreamStatus = upstream.status;
      upstreamRequestId = upstream.headers.get('x-request-id') ?? undefined;

      if (!upstream.ok) {
        outcome = 'upstream_error';
        status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
        if (!clientDisconnected()) {
          json(response, status, anthropic ? anthropicError('Upstream request failed') : errorBody('Upstream request failed', 'upstream_error'));
        }
        return;
      }

      const id = `${anthropic ? 'msg' : 'resp'}_${randomUUID().replaceAll('-', '')}`;
      if (chatRequest.stream) {
        status = 200;
        if (clientDisconnected()) return;
        response.writeHead(status, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive'
        });
        const events = anthropic
          ? chatSseToAnthropicEvents(upstream.body, id, chatRequest.model)
          : chatSseToResponseEvents(upstream.body, id, chatRequest.model);
        const iterator = events[Symbol.asyncIterator]();
        while (true) {
          const { done, value: event } = await nextStreamEvent(iterator, controller.signal);
          if (done) break;
          if (clientDisconnected()) return;
          response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        }
        if (!clientDisconnected()) response.end();
        return;
      }

      const completion = await upstream.json();
      status = 200;
      if (!clientDisconnected()) {
        json(response, status, anthropic
          ? chatCompletionToAnthropicMessage(completion, id, chatRequest.model)
          : responseObject(
            id,
            chatRequest.model,
            chatMessageToResponseOutput(completion.choices?.[0]?.message ?? {}, id, chatRequest.model),
            'completed',
            responseUsage(completion.usage)
          ));
      }
      return;
    } catch (error) {
      if (outcome === 'client_abort') return;
      if (outcome === 'timeout') {
        status = 504;
        const body = pathname === '/v1/messages'
          ? anthropicError('Upstream request timed out.', 'timeout_error')
          : errorBody('Upstream request timed out.', 'timeout');
        if (response.headersSent) {
          if (!clientDisconnected()) {
            response.write(`event: error\ndata: ${JSON.stringify(body)}\n\n`);
            response.end();
          }
          return;
        }
        if (!clientDisconnected()) json(response, status, body);
        return;
      }
      if (response.headersSent) {
        status = 502;
        outcome = 'proxy_error';
        const body = pathname === '/v1/messages'
          ? anthropicError('Upstream stream failed')
          : errorBody('Upstream stream failed', 'upstream_stream_error');
        if (!clientDisconnected()) {
          response.write(`event: error\ndata: ${JSON.stringify(body)}\n\n`);
          response.end();
        }
        return;
      }
      status = error.status ?? (error instanceof SyntaxError ? 400 : 502);
      if (!(error instanceof SyntaxError) && !error.status) outcome = 'upstream_error';
      const body = error.body ?? errorBody(
        error instanceof SyntaxError ? 'Invalid JSON request body' : 'Upstream request failed',
        error instanceof SyntaxError ? 'invalid_json' : 'upstream_error'
      );
      if (!clientDisconnected()) json(response, status, body);
      return;
    } finally {
      clearTimeout(timeout);
      request.removeListener('aborted', clientAborted);
      response.removeListener('close', clientAborted);
      log({
        method: request.method,
        path: pathname,
        status,
        durationMs: Math.round(performance.now() - startedAt),
        outcome,
        ...(upstreamStatus === undefined ? {} : { upstreamStatus }),
        ...(upstreamRequestId === undefined ? {} : { upstreamRequestId })
      });
    }
  });
}

export async function* chatSseToResponseEvents(readable, responseId, model) {
  if (!readable) throw new Error('Upstream stream has no body.');

  let textItem;
  let usage;
  const toolItems = new Map();

  yield { type: 'response.created', response: responseObject(responseId, model, [], 'in_progress') };

  for await (const data of sseDataPayloads(readable)) {
    if (data === '[DONE]') {
      for (const [index, item] of toolItems) {
        yield outputItemDone(item, toolOutputIndex(textItem, toolItems, index));
      }
      if (textItem) yield outputItemDone(textItem, 0);
      yield {
        type: 'response.completed',
        response: responseObject(responseId, model, responseOutput(textItem, toolItems), 'completed', responseUsage(usage))
      };
      return;
    }

    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      throw new Error('Malformed upstream SSE JSON frame.');
    }
    if (payload.usage) usage = payload.usage;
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

  throw new Error('Upstream SSE stream ended before [DONE].');
}

function nextStreamEvent(iterator, signal) {
  if (signal.aborted) return Promise.reject(signal.reason);

  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  return Promise.race([iterator.next(), aborted])
    .finally(() => signal.removeEventListener('abort', abort));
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

function responseObject(id, model, output, status = 'completed', usage) {
  return {
    id,
    object: 'response',
    created_at: Math.floor(Date.now() / 1000),
    model,
    status,
    output,
    ...(usage === undefined ? {} : { usage })
  };
}

function responseUsage(usage) {
  if (!usage) return undefined;
  const input_tokens = usage.prompt_tokens ?? 0;
  const output_tokens = usage.completion_tokens ?? 0;
  return { input_tokens, output_tokens, total_tokens: input_tokens + output_tokens };
}

function errorBody(message, code) {
  return openAiError(0, message, code).body;
}

function json(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function readJson(request, anthropic) {
  let size = 0;
  let tooLarge = false;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) {
      tooLarge = true;
    } else {
      chunks.push(chunk);
    }
  }
  if (tooLarge) {
    throw requestBodyError(anthropic, 413, 'Request body is too large.', 'request_too_large');
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw requestBodyError(anthropic, 400, 'Invalid JSON request body', 'invalid_json');
    }
    throw error;
  }
}

function requestBodyError(anthropic, status, message, code) {
  const body = anthropic
    ? anthropicError(message, 'invalid_request_error')
    : errorBody(message, code);
  const error = new Error(message);
  error.status = status;
  error.body = body;
  return error;
}
