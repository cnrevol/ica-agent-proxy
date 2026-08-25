import { createProxyServer } from './server.mjs';

const apiKey = process.env.IBMICA_API_KEY;
if (!apiKey) throw new Error('IBMICA_API_KEY is not set.');

const port = parsePort(process.argv.slice(2));
const server = createProxyServer({
  apiKey,
  upstreamBaseUrl: process.env.IBMICA_BASE_URL ?? 'https://api.nextgen-beta.ica.ibm.com/ica/v1',
  upstreamChatCompletionsUrl: process.env.IBMICA_CHAT_COMPLETIONS_URL,
  log: (entry) => console.error(`[proxy] ${entry.method} ${entry.path} ${entry.status}`)
});

server.listen(port, '127.0.0.1', () => {
  console.error(`[proxy] listening on 127.0.0.1:${port}`);
});

function parsePort(args) {
  if (args.length === 0) return 8787;
  if (args.length !== 2 || args[0] !== '--port' || !/^\d+$/.test(args[1])) {
    throw new Error('Usage: node src/index.mjs [--port 8787]');
  }

  const port = Number(args[1]);
  if (port < 1 || port > 65535) throw new Error('Port must be between 1 and 65535.');
  return port;
}
