const OBSERVATION_HISTORY_SYSTEM_PROMPT = 'Observation blocks summarize previous local actions and results. Treat them as conversation context only. Do not reproduce Observation markup or write fake tool/function-call syntax. If another action is needed, use the available tool interface.';

export function anthropicRequestToChat(request) {
  const convertedMessages = [];
  let hasObservationHistory = false;
  for (const message of request.messages ?? []) {
    if (hasToolHistory(message)) hasObservationHistory = true;
    convertedMessages.push(...anthropicMessageToChat(message));
  }

  const messages = [];
  const system = anthropicText(request.system);
  if (system && hasObservationHistory) {
    messages.push({ role: 'system', content: `${system}\n\n${OBSERVATION_HISTORY_SYSTEM_PROMPT}` });
  } else if (system) {
    messages.push({ role: 'system', content: system });
  } else if (hasObservationHistory) {
    messages.push({ role: 'system', content: OBSERVATION_HISTORY_SYSTEM_PROMPT });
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

  const decoder = new TextDecoder();
  let buffer = '';
  let textBlockOpen = false;
  const toolBlocks = new Map();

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
        if (textBlockOpen) yield { type: 'content_block_stop', index: 0 };
        for (const [index, block] of toolBlocks) {
          yield { type: 'content_block_stop', index: block.outputIndex };
        }
        yield {
          type: 'message_delta',
          delta: { stop_reason: toolBlocks.size > 0 ? 'tool_use' : 'end_turn', stop_sequence: null },
          usage: { output_tokens: 0 }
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
  }

  throw new Error('Upstream SSE stream ended before [DONE].');
}

export function anthropicError(message, type = 'api_error') {
  return {
    type: 'error',
    error: { type, message }
  };
}

function anthropicMessageToChat(message) {
  if (!['user', 'assistant'].includes(message.role)) {
    throw compatibilityError(`Unsupported Anthropic message role: ${message.role}.`);
  }

  if (!Array.isArray(message.content)) {
    return [{ role: message.role, content: message.content ?? '' }];
  }

  const text = message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text ?? '')
    .join('');
  const toolUses = message.content.filter((part) => part.type === 'tool_use');
  const toolResults = message.content.filter((part) => part.type === 'tool_result');

  const converted = [];
  if (message.role === 'assistant' && toolUses.length > 0) {
    converted.push({ role: 'assistant', content: [text, ...toolUses.map(toolUseText)].filter(Boolean).join('\n') });
  } else if (text || toolResults.length === 0) {
    converted.push({ role: message.role, content: text });
  }

  for (const part of toolResults) {
    converted.push({
      role: 'user',
      content: toolResultText(part)
    });
  }

  return converted;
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

function hasToolHistory(message) {
  return Array.isArray(message.content) && message.content.some((part) => part.type === 'tool_use' || part.type === 'tool_result');
}

function toolUseText(part) {
  return [
    '[Observation]',
    `Assistant requested local action: ${part.name ?? ''}`,
    `Request id: ${part.id ?? ''}`,
    `Input: ${JSON.stringify(part.input ?? {})}`,
    '[/Observation]'
  ].join('\n');
}

function toolResultText(part) {
  return [
    '[Observation]',
    `Local action result for request ${part.tool_use_id ?? ''}:`,
    anthropicText(part.content),
    '[/Observation]'
  ].join('\n');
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
