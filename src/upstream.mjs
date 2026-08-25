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

  const upstreamBaseUrl = env.IBMICA_BASE_URL ?? 'https://api.nextgen-beta.ica.ibm.com/ica/v1';
  return {
    apiKey,
    upstreamBaseUrl,
    upstreamChatCompletionsUrl: env.IBMICA_CHAT_COMPLETIONS_URL,
    requestTimeoutMs: resolveRequestTimeoutMs(env.IBMICA_REQUEST_TIMEOUT_MS)
  };
}
