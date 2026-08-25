export const DEFAULT_IBMICA_BASE_URL = 'https://api.servicesessentials.ibm.com';
export const DEFAULT_IBMICA_API_PATH = '/v1';
export const DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH = '/chat-models/chat/completions';
export const DEFAULT_IBMICA_REQUEST_TIMEOUT_MS = 120000;

export function resolveRequestTimeoutMs(value) {
  if (value === undefined) return DEFAULT_IBMICA_REQUEST_TIMEOUT_MS;
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error('IBMICA_REQUEST_TIMEOUT_MS must be a positive integer.');
  }
  const timeout = Number(value);
  if (!Number.isSafeInteger(timeout)) {
    throw new Error('IBMICA_REQUEST_TIMEOUT_MS must be a safe positive integer.');
  }
  return timeout;
}

export function resolveUpstreamConfig(env) {
  const apiKey = env.IBMICA_API_KEY;
  if (!apiKey) throw new Error('IBMICA_API_KEY is not set.');

  return {
    apiKey,
    upstreamBaseUrl: env.IBMICA_BASE_URL ?? DEFAULT_IBMICA_BASE_URL,
    upstreamApiPath: env.IBMICA_API_PATH ?? DEFAULT_IBMICA_API_PATH,
    upstreamChatCompletionsPath: env.IBMICA_CHAT_COMPLETIONS_PATH ?? DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH,
    upstreamChatCompletionsUrl: env.IBMICA_CHAT_COMPLETIONS_URL,
    requestTimeoutMs: resolveRequestTimeoutMs(env.IBMICA_REQUEST_TIMEOUT_MS)
  };
}

export function chatCompletionsUrl({
  upstreamBaseUrl,
  upstreamApiPath = '',
  upstreamChatCompletionsPath = DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH,
  upstreamChatCompletionsUrl
}) {
  if (upstreamChatCompletionsUrl) return String(upstreamChatCompletionsUrl);
  return joinUrl(joinUrlOnce(upstreamBaseUrl, upstreamApiPath), upstreamChatCompletionsPath);
}

function joinUrl(base, path) {
  return `${String(base).replace(/\/+$/, '')}/${String(path).replace(/^\/+|\/+$/g, '')}`;
}

function joinUrlOnce(base, path) {
  const normalizedBase = String(base).replace(/\/+$/, '');
  const normalizedPath = String(path).replace(/^\/+|\/+$/g, '');
  return normalizedPath && normalizedBase.endsWith(`/${normalizedPath}`)
    ? normalizedBase
    : normalizedPath
      ? joinUrl(normalizedBase, normalizedPath)
      : normalizedBase;
}
