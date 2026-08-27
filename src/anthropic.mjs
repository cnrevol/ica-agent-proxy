import { sseDataPayloads } from './sse.mjs';

export function anthropicRequestToChat(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    throw compatibilityError('Anthropic request must be an object.');
  }
  if (!Array.isArray(request.messages)) {
    throw compatibilityError('Anthropic messages must be an array.');
  }

  const convertedMessages = [];
  for (const message of request.messages) {
    convertedMessages.push(...anthropicMessageToChat(message));
  }

  const messages = [];
  const system = anthropicText(request.system);
  if (system) {
    messages.push({ role: 'system', content: system });
  }
  messages.push(...convertedMessages);

  return {
    model: request.model,
    stream: request.stream === true,
    messages,
    ...(request.max_tokens === undefined ? {} : { max_tokens: request.max_tokens }),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.top_p === undefined ? {} : { top_p: request.top_p }),
    ...(request.tools ? { tools: request.tools.map(anthropicToolToChat) } : {})
  };
}

export function chatCompletionToAnthropicMessage(completion, id, model) {
  const message = completion.choices?.[0]?.message ?? {};
  const content = [];

  if (message.content) {
    content.push({ type: 'text', text: message.content });
  }

  for (const toolCall of message.tool_calls ?? []) {
    content.push({
      type: 'tool_use',
      id: toolCall.id,
      name: toolCall.function?.name ?? '',
      input: parseToolInput(toolCall.function?.arguments)
    });
  }

  return {
    id,
    type: 'message',
    role: 'assistant',
    model,
    content,
    stop_reason: content.some((item) => item.type === 'tool_use') ? 'tool_use' : 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: completion.usage?.prompt_tokens ?? 0,
      output_tokens: completion.usage?.completion_tokens ?? 0
    }
  };
}

export async function* chatSseToAnthropicEvents(readable, messageId, model) {
  if (!readable) throw new Error('Upstream stream has no body.');

  const message = {
    id: messageId,
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: 0, output_tokens: 0 }
  };
  yield { type: 'message_start', message };

  let textBlockOpen = false;
  let usage;
  const toolBlocks = new Map();

  for await (const data of sseDataPayloads(readable)) {
    if (data === '[DONE]') {
      if (textBlockOpen) yield { type: 'content_block_stop', index: 0 };
      for (const [, block] of toolBlocks) {
        yield { type: 'content_block_stop', index: block.outputIndex };
      }
      yield {
        type: 'message_delta',
        delta: { stop_reason: toolBlocks.size > 0 ? 'tool_use' : 'end_turn', stop_sequence: null },
        usage: anthropicOutputUsage(usage)
      };
      yield { type: 'message_stop' };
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
      if (!textBlockOpen) {
        textBlockOpen = true;
        yield { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } };
      }
      yield { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: delta.content } };
    }

    for (const call of delta.tool_calls ?? []) {
      const rawIndex = call.index ?? 0;
      let block = toolBlocks.get(rawIndex);
      if (!block) {
        block = {
          outputIndex: (textBlockOpen ? 1 : 0) + toolBlocks.size,
          id: call.id ?? `toolu_${messageId}_${rawIndex}`,
          name: call.function?.name ?? ''
        };
        toolBlocks.set(rawIndex, block);
        yield {
          type: 'content_block_start',
          index: block.outputIndex,
          content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} }
        };
      }
      if (call.function?.arguments) {
        yield {
          type: 'content_block_delta',
          index: block.outputIndex,
          delta: { type: 'input_json_delta', partial_json: call.function.arguments }
        };
      }
    }
  }

  throw new Error('Upstream SSE stream ended before [DONE].');
}

function anthropicOutputUsage(usage) {
  return { output_tokens: usage?.completion_tokens ?? 0 };
}

export function anthropicError(message, type = 'api_error') {
  return {
    type: 'error',
    error: { type, message }
  };
}

function anthropicMessageToChat(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) {
    throw compatibilityError('Anthropic messages must be objects.');
  }
  if (!['user', 'assistant'].includes(message.role)) {
    throw compatibilityError(`Unsupported Anthropic message role: ${message.role}.`);
  }

  if (!Array.isArray(message.content)) {
    if (message.content !== undefined && typeof message.content !== 'string') {
      throw compatibilityError('Anthropic message content must be a string or an array of content blocks.');
    }
    return [{ role: message.role, content: message.content ?? '' }];
  }

  for (const part of message.content) {
    if (!part || typeof part !== 'object') {
      throw compatibilityError('Anthropic message content blocks must be objects.');
    }
    if (!['text', 'tool_use', 'tool_result'].includes(part.type)) {
      throw compatibilityError(`Unsupported Anthropic message content block type: ${part.type}.`);
    }
    if (part.type === 'text' && typeof part.text !== 'string') {
      throw compatibilityError('Anthropic text content must be a string.');
    }
  }

  const text = message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('');
  const toolUses = message.content.filter((part) => part.type === 'tool_use');
  const toolResults = message.content.filter((part) => part.type === 'tool_result');

  if (message.role === 'assistant' && toolResults.length > 0) {
    throw compatibilityError('Anthropic assistant messages cannot contain tool_result content.');
  }
  if (message.role === 'user' && toolUses.length > 0) {
    throw compatibilityError('Anthropic user messages cannot contain tool_use content.');
  }

  if (message.role === 'user') {
    return anthropicUserContentToChat(message.content);
  }

  const converted = [];
  if (message.role === 'assistant' && toolUses.length > 0) {
    converted.push({
      role: 'assistant',
      content: text || null,
      tool_calls: toolUses.map((part) => ({
        id: requiredString(part.id, 'tool_use id'),
        type: 'function',
        function: {
          name: requiredString(part.name, 'tool_use name'),
          arguments: JSON.stringify(part.input ?? {})
        }
      }))
    });
  } else {
    converted.push({ role: message.role, content: text });
  }

  return converted;
}

function anthropicUserContentToChat(content) {
  const converted = [];
  let text = '';
  const flushText = () => {
    if (text) {
      converted.push({ role: 'user', content: text });
      text = '';
    }
  };

  for (const part of content) {
    if (part.type === 'text') {
      text += part.text;
    } else if (part.type === 'tool_result') {
      flushText();
      converted.push({
        role: 'tool',
        tool_call_id: requiredString(part.tool_use_id, 'tool_result tool_use_id'),
        content: toolResultContent(part.content)
      });
    }
  }

  flushText();
  return converted.length > 0 ? converted : [{ role: 'user', content: '' }];
}

function anthropicToolToChat(tool) {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.input_schema ?? { type: 'object', properties: {} }
    }
  };
}

function requiredString(value, field) {
  if (typeof value !== 'string' || value.length === 0) {
    throw compatibilityError(`Anthropic ${field} must be a non-empty string.`);
  }
  return value;
}

function toolResultContent(value) {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value) || value.some((part) => !part || part.type !== 'text' || typeof part.text !== 'string')) {
    throw compatibilityError('Anthropic tool_result content must be text.');
  }
  return value.map((part) => part.text).join('');
}

function anthropicText(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('');
  }
  throw compatibilityError('Unsupported Anthropic text content.');
}

function parseToolInput(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function compatibilityError(message) {
  const error = new Error(message);
  error.status = 400;
  error.body = anthropicError(message, 'invalid_request_error');
  return error;
}
