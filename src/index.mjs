import { createProxyServer } from './server.mjs';
import { resolveUpstreamConfig } from './upstream.mjs';

const port = parsePort(process.argv.slice(2));
const server = createProxyServer({
  ...resolveUpstreamConfig(process.env),
  log: (entry) => console.error([
    `[proxy] ${entry.method} ${entry.path} ${entry.status}`,
    `durationMs=${entry.durationMs}`,
    `outcome=${entry.outcome}`,
    ...(entry.upstreamStatus === undefined ? [] : [`upstreamStatus=${entry.upstreamStatus}`]),
    ...(entry.upstreamRequestId === undefined ? [] : [`upstreamRequestId=${entry.upstreamRequestId}`])
  ].join(' '))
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
