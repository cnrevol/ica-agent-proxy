export const DEFAULT_IBMICA_BASE_URL = 'https://api.servicesessentials.ibm.com';
export const DEFAULT_IBMICA_API_PATH = '/v1';
export const DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH = '/chat-models/chat/completions';

export function resolveUpstreamConfig(env = process.env) {
  const apiKey = env.IBMICA_API_KEY;
  if (!apiKey) throw new Error('IBMICA_API_KEY is not set.');

  const upstreamBaseUrl = joinUrlOnce(
    env.IBMICA_BASE_URL ?? DEFAULT_IBMICA_BASE_URL,
    env.IBMICA_API_PATH ?? DEFAULT_IBMICA_API_PATH
  );

  return {
    apiKey,
    upstreamBaseUrl,
    upstreamChatCompletionsUrl: env.IBMICA_CHAT_COMPLETIONS_URL
      ? String(env.IBMICA_CHAT_COMPLETIONS_URL)
      : joinUrl(upstreamBaseUrl, env.IBMICA_CHAT_COMPLETIONS_PATH ?? DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH)
  };
}

export function chatCompletionsUrl(config) {
  return config.upstreamChatCompletionsUrl ?? joinUrl(
    config.upstreamBaseUrl,
    config.upstreamChatCompletionsPath ?? DEFAULT_IBMICA_CHAT_COMPLETIONS_PATH
  );
}

function joinUrl(base, path) {
  return `${String(base).replace(/\/+$/, '')}/${String(path).replace(/^\/+|\/+$/g, '')}`;
}

function joinUrlOnce(base, path) {
  const normalizedBase = String(base).replace(/\/+$/, '');
  const normalizedPath = String(path).replace(/^\/+|\/+$/g, '');
  return normalizedBase.endsWith(`/${normalizedPath}`) ? normalizedBase : joinUrl(normalizedBase, normalizedPath);
}
