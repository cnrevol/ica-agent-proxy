export function responsesRequestToChat(request) {
  const input = Array.isArray(request.input)
    ? request.input
    : [{ role: 'user', content: request.input }];

  return {
    model: request.model,
    stream: request.stream === true,
    messages: input.filter((item) => item.type !== 'additional_tools').map(toChatMessage),
    ...(request.max_output_tokens === undefined ? {} : { max_tokens: request.max_output_tokens }),
    ...(request.tools ? { tools: request.tools.map(toChatTool) } : {})
  };
}

function toChatTool(tool) {
  if (tool.type !== 'function') {
    throw compatibilityError(`Unsupported Responses tool type: ${tool.type}.`);
  }

  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters ?? { type: 'object', properties: {} }
    }
  };
}

function toChatMessage(item) {
  if (item.type === 'message') {
    item = { ...item, type: undefined };
  }

  if (item.type === 'function_call') {
    validateFunctionCall(item);
    return {
      role: 'assistant',
      content: null,
      tool_calls: [{
        id: item.call_id,
        type: 'function',
        function: { name: item.name, arguments: item.arguments }
      }]
    };
  }

  if (item.type === 'function_call_output') {
    validateFunctionCallOutput(item);
    return {
      role: 'tool',
      tool_call_id: item.call_id,
      content: item.output
    };
  }

  if (item.type !== undefined) {
    throw compatibilityError(`Unsupported Responses input item type: ${item.type}.`);
  }

  if (!['assistant', 'developer', 'system', 'user'].includes(item.role)) {
    throw compatibilityError(`Unsupported Responses message role: ${item.role}.`);
  }

  const content = Array.isArray(item.content)
    ? toChatContent(item)
    : item.content;

  return { role: item.role, content };
}

function toChatContent(item) {
  if (item.role === 'assistant') {
    return item.content.map(toChatText).join('');
  }
  return item.content.map(toChatContentPart);
}

function validateFunctionCall(item) {
  validateString(item.call_id, 'function_call call_id');
  validateString(item.name, 'function_call name');
  validateString(item.arguments, 'function_call arguments');
}

function validateFunctionCallOutput(item) {
  validateString(item.call_id, 'function_call_output call_id');
  validateString(item.output, 'function_call_output output');
}

function validateString(value, field) {
  if (typeof value !== 'string') {
    throw compatibilityError(`Invalid Responses ${field}: expected a string.`);
  }
}

function toChatContentPart(part) {
  if (part.type === 'input_text') {
    return { type: 'text', text: part.text };
  }

  if (part.type === 'output_text') {
    return { type: 'text', text: part.text };
  }

  if (part.type === 'input_image') {
    return { type: 'image_url', image_url: { url: part.image_url } };
  }

  throw compatibilityError(`Unsupported Responses content type: ${part.type}.`);
}

function toChatText(part) {
  if (part.type === 'input_text' || part.type === 'output_text') {
    return part.text ?? '';
  }

  throw compatibilityError(`Unsupported Responses content type: ${part.type}.`);
}

export function chatMessageToResponseOutput(message, responseId, model) {
  const content = message.content ?? '';
  const output = [];

  if (content) {
    output.push({
      id: `msg_${responseId}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: content, annotations: [] }]
    });
  }

  for (const toolCall of message.tool_calls ?? []) {
    output.push({
      id: toolCall.id,
      type: 'function_call',
      status: 'completed',
      call_id: toolCall.id,
      name: toolCall.function.name,
      arguments: toolCall.function.arguments,
      model
    });
  }

  return output;
}

export function openAiError(status, message, code) {
  return {
    status,
    body: {
      error: {
        message,
        type: 'invalid_request_error',
        ...(code === undefined ? {} : { code })
      }
    }
  };
}

function compatibilityError(message) {
  const { status, body } = openAiError(400, message, 'unsupported_input');
  const error = new Error(message);
  error.status = status;
  error.body = body;
  return error;
}
