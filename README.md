# Codex/Claude Code-to-IBM ICA local proxy

This Node-built-ins-only proxy accepts Codex Responses API requests and Claude Code Anthropic Messages API requests locally, then forwards their translated Chat Completions requests to IBM ICA or a compatible gateway. It listens only on `127.0.0.1` and reads upstream credentials solely from the environment.

## Prerequisites

- Node.js with built-in `fetch` (Node 18+)
- Codex CLI or Codex Desktop
- An IBM ICA key set in the environment of the process that starts the proxy:

```powershell
$env:IBMICA_API_KEY = '...'
```

Do not put the key in source files, configuration files, or command-line arguments.

## Start Codex CLI through the launcher

From `codex-ica-proxy`:

```powershell
.\scripts\start-codex.ps1
```

Optional parameters:

```powershell
.\scripts\start-codex.ps1 -Port 8787 -Model gpt-5.6-terra-dzus
$env:IBMICA_REQUEST_TIMEOUT_MS = '120000' # optional; default is 120000
$env:IBMICA_INCLUDE_STREAM_USAGE = 'true' # optional; default is false
```

`IBMICA_REQUEST_TIMEOUT_MS` must be a positive safe integer; invalid values prevent proxy startup. `IBMICA_INCLUDE_STREAM_USAGE` accepts `true`, `1`, `false`, `0`, or an empty value. Stream usage requests are disabled by default for upstream gateway compatibility; when disabled or unavailable, Anthropic stream responses report required usage as `0` and Responses stream responses omit `usage`. The proxy cancels its upstream work when the local client disconnects.

The launcher starts `node src/index.mjs --port <Port>`, waits up to 10 seconds for `http://127.0.0.1:<Port>/health`, adds `localhost`, `127.0.0.1`, and `::1` to `NO_PROXY` so Codex reaches the loopback proxy directly, then starts Codex with this local base URL override:

```powershell
codex -c 'model_provider="ibmica2"' -c 'model_providers.ibmica2.base_url="http://127.0.0.1:8787/v1"' -m gpt-5.6-terra-dzus
```

When Codex exits, the launcher stops the proxy it started.

## Codex Desktop configuration

Start the proxy in a separate PowerShell window and keep that process running while using Desktop:

```powershell
node .\src\index.mjs --port 8787
```

Set the IBM ICA provider's exact Desktop configuration to use the same local base URL:

```toml
[model_providers.ibmica2]
base_url = "http://127.0.0.1:8787/v1"
```

Delete any `wire_api = "chat"` line. It is unsupported; Codex must use its Responses API protocol with this proxy. Desktop cannot reach IBM ICA through the proxy if the proxy process is not kept running.

## Claude Code configuration

Start the proxy in a separate PowerShell window and keep that process running while using Claude Code:

```powershell
$env:IBMICA_API_KEY = '...'
node .\src\index.mjs --port 8787
```

Then point Claude Code at the local Anthropic-compatible proxy:

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8787",
    "ANTHROPIC_MODEL": "gpt-5.6-terra-dzus",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "gpt-5.6-terra-dzus",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "gpt-5.6-terra-dzus",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "gpt-5.6-terra-dzus",
    "CLAUDE_CODE_SUBAGENT_MODEL": "gpt-5.6-terra-dzus"
  }
}
```

Claude Code calls `POST /v1/messages` on this local proxy. The proxy converts that request to Chat Completions and sends it upstream with `Authorization: Bearer $env:IBMICA_API_KEY`. By default it calls `https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions`. Set `IBMICA_CHAT_COMPLETIONS_URL` to use an exact endpoint; otherwise, compose one with `IBMICA_BASE_URL`, `IBMICA_API_PATH` (default `/v1`), and `IBMICA_CHAT_COMPLETIONS_PATH` (default `/chat-models/chat/completions`).

For the older ICA path where the working endpoint is:

```text
https://api.nextgen-beta.ica.ibm.com/ica/v1/chat-models/chat/completions
```

set:

```powershell
$env:IBMICA_CHAT_COMPLETIONS_URL = 'https://api.nextgen-beta.ica.ibm.com/ica/v1/chat-models/chat/completions'
```

## Direct proxy use

```powershell
node .\src\index.mjs --port 8787
Invoke-RestMethod http://127.0.0.1:8787/health
```

The health response is:

```json
{"status":"ok"}
```

The proxy logs safe lifecycle metadata only: method, pathname, status, duration, outcome, and—when available—upstream status and request ID. It never logs request bodies, query strings, headers, authorization values, or keys.

Anthropic tool-use history is forwarded as native Chat Completions assistant `tool_calls` followed by adjacent `tool` result messages before any later user text; it is not converted to Observation text.

## Live validation

With the proxy running on the default loopback port and `IBMICA_API_KEY` present only in the environment, run:

```powershell
node .\scripts\validate-live.mjs
```

The validation calls IBM ICA Chat Completions directly, then calls the local Responses proxy and the local Anthropic Messages proxy with model `gpt-5.6-terra-dzus` by default. It exits successfully only when all calls return text and the proxied text includes `OK`. It prints only each HTTP status and final text length; it does not print keys, headers, or bodies. Use `IBMICA_BASE_URL`, `IBMICA_CHAT_COMPLETIONS_URL`, `MODEL`, and `PORT` environment variables to override the upstream URL, exact Chat Completions URL, model, and proxy port.

### Observed validation result

Validation executed on 2026-08-18 with model `gpt-5.6-terra-dzus`: direct Chat Completions returned HTTP 200 and proxied Responses returned HTTP 200. The installed Codex CLI version was `0.147.0`. The Codex CLI smoke test could not initialize under the workspace sandbox: `failed to initialize in-process app-server client: Access is denied. (os error 5)`. This is an environment limitation; no IBM ICA request status was produced by that smoke attempt.
