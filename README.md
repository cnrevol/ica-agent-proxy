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

## Upstream configuration

The upstream IBM ICA Chat Completions URL is built from one shared set of environment variables:

```powershell
$env:IBMICA_API_KEY = '...'
$env:IBMICA_BASE_URL = 'https://api.servicesessentials.ibm.com' # optional; this is the default
$env:IBMICA_API_PATH = '/v1'                                   # optional; this is the default
```

By default, the proxy sends upstream requests to:

```text
https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions
```

The fixed Chat Completions suffix is `/chat-models/chat/completions`. Override it only if a gateway uses a different route:

```powershell
$env:IBMICA_CHAT_COMPLETIONS_PATH = '/custom/chat/completions'
```

If a gateway requires a full exact URL, that takes precedence over `IBMICA_BASE_URL`, `IBMICA_API_PATH`, and `IBMICA_CHAT_COMPLETIONS_PATH`:

```powershell
$env:IBMICA_CHAT_COMPLETIONS_URL = 'https://gateway.example/v1/chat/completions'
```

## Start Codex CLI through the launcher

From `codex-ica-proxy`:

```powershell
.\scripts\start-codex.ps1
```

Optional parameters:

```powershell
.\scripts\start-codex.ps1 -Port 8787 -Model gpt-5.6-terra-dzus
.\scripts\start-codex.ps1 -UpstreamBaseUrl 'https://api.servicesessentials.ibm.com/v1'
```

The launcher defaults to the new IBM ICA base URL `https://api.servicesessentials.ibm.com/v1`. It clears any stale `IBMICA_CHAT_COMPLETIONS_URL` override unless `-KeepExactChatCompletionsUrl` is passed. It starts `node src/index.mjs --port <Port>`, waits up to 10 seconds for `http://127.0.0.1:<Port>/health`, adds `localhost`, `127.0.0.1`, and `::1` to both `NO_PROXY` and `no_proxy` so Codex reaches the loopback proxy directly, then starts Codex with this local base URL override:

```powershell
codex -c 'model_provider="ibmica2"' -c 'model_providers.ibmica2.base_url="http://127.0.0.1:8787/v1"' -m gpt-5.6-terra-dzus
```

When Codex exits, the launcher stops the proxy it started.

## Start proxy and Codex separately

In the first PowerShell window, start only the shared proxy:

```powershell
cd C:\worksapce\deepseek\dsh-plugin\codex-ica-proxy
$env:IBMICA_API_KEY = '...'
.\scripts\start-proxy.ps1
```

In a second PowerShell window, start Codex through the client launcher:

```powershell
cd C:\worksapce\deepseek\dsh-plugin\codex-ica-proxy
.\scripts\start-codex-client.ps1
```

Do not start Codex with a plain `codex` command in a fresh shell when the system has an HTTP proxy configured. The client launcher is intentionally minimal: it sets both `NO_PROXY` and `no_proxy` to `localhost,127.0.0.1,::1`, then runs `codex @args`. It relies on your existing Codex `config.toml` for the provider and `base_url`.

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

Claude Code calls `POST /v1/messages` on this local proxy. The proxy converts that request to Chat Completions and sends it upstream with `Authorization: Bearer $env:IBMICA_API_KEY`. Codex and Claude Code share the same upstream proxy variables; only their local client base URLs differ.

For the older ICA host, the same default path works when the base URL includes `/ica/v1`:

```text
https://api.nextgen-beta.ica.ibm.com/ica/v1/chat-models/chat/completions
```

set:

```powershell
$env:IBMICA_BASE_URL = 'https://api.nextgen-beta.ica.ibm.com/ica/v1'
```

## Direct proxy use

```powershell
$env:IBMICA_API_KEY = '...'
.\scripts\start-proxy.ps1
Invoke-RestMethod http://127.0.0.1:8787/health
```

The health response is:

```json
{"status":"ok"}
```

The proxy started by `scripts\start-proxy.ps1` supports both clients at the same time:

```text
Codex base_url: http://127.0.0.1:8787/v1
Claude Code ANTHROPIC_BASE_URL: http://127.0.0.1:8787
```

The proxy logs only request method, pathname, and status. It deliberately does not log headers or bodies.

## Live validation

With the proxy running on the default loopback port and `IBMICA_API_KEY` present only in the environment, run:

```powershell
node .\scripts\validate-live.mjs
```

The validation calls IBM ICA Chat Completions directly, then calls the local Responses proxy and the local Anthropic Messages proxy with model `gpt-5.6-terra-dzus` by default. It exits successfully only when all calls return text and the proxied text includes `OK`. It prints only each HTTP status and final text length; it does not print keys, headers, or bodies. Use `IBMICA_BASE_URL`, `IBMICA_API_PATH`, `IBMICA_CHAT_COMPLETIONS_PATH`, `IBMICA_CHAT_COMPLETIONS_URL`, `MODEL`, and `PORT` environment variables to override the upstream service URL, API path, Chat Completions path, exact Chat Completions URL, model, and proxy port.

### Observed validation result

Validation executed on 2026-08-18 with model `gpt-5.6-terra-dzus`: direct Chat Completions returned HTTP 200 and proxied Responses returned HTTP 200. The installed Codex CLI version was `0.147.0`. The Codex CLI smoke test could not initialize under the workspace sandbox: `failed to initialize in-process app-server client: Access is denied. (os error 5)`. This is an environment limitation; no IBM ICA request status was produced by that smoke attempt.
