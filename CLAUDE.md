# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Runtime and commands

This is an ESM Node.js project that deliberately uses only Node built-ins. Use Node.js 18+ (built-in `fetch` is required). There is no build step, dependency-install step, or lint command defined in `package.json`.

```powershell
# Start the loopback-only proxy (requires IBMICA_API_KEY in the environment)
.\scripts\start-proxy.ps1
.\scripts\start-proxy.ps1 -Port 8787 -UpstreamBaseUrl 'https://api.servicesessentials.ibm.com/v1'

# Start Codex against an already-running proxy
.\scripts\start-codex-client.ps1
.\scripts\start-codex-client.ps1 -Port 8787 -Model gpt-5.6-terra-dzus

# Start Codex through the launcher; it starts the proxy, waits for /health, then stops it on exit
.\scripts\start-codex.ps1
.\scripts\start-codex.ps1 -Port 8787 -Model gpt-5.6-terra-dzus
.\scripts\start-codex.ps1 -UpstreamBaseUrl 'https://api.servicesessentials.ibm.com/v1'

# Run all JavaScript tests
npm test

# Run one JavaScript test file
node --test test\server.test.mjs
node --test test\translate.test.mjs
node --test test\anthropic.test.mjs

# Run PowerShell checks
powershell -NoProfile -ExecutionPolicy Bypass -File test\health-check-deadline.ps1
npm run test:launcher
npm run test:proxy-launcher
npm run test:codex-client-launcher

# With a running local proxy and IBMICA_API_KEY, validate direct and proxied live calls
node .\scripts\validate-live.mjs
```

`validate-live.mjs` uses the same upstream configuration module as the proxy entry point. The process entry point requires `IBMICA_API_KEY`. By default `src/upstream.mjs` builds `https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions` from `IBMICA_BASE_URL` defaulting to `https://api.servicesessentials.ibm.com`, `IBMICA_API_PATH` defaulting to `/v1`, and `IBMICA_CHAT_COMPLETIONS_PATH` defaulting to `/chat-models/chat/completions`. `IBMICA_CHAT_COMPLETIONS_URL` supplies a full exact endpoint and takes precedence over the composed URL. `scripts/start-proxy.ps1` starts only the shared local proxy for both Codex and Claude Code. `scripts/start-codex-client.ps1` is a minimal wrapper that sets both `NO_PROXY` and `no_proxy` to `localhost,127.0.0.1,::1`, then runs `codex @args`; it relies on the user's Codex `config.toml` for provider configuration. `scripts/start-codex.ps1` starts the proxy and then launches Codex. The proxy launch scripts default to `https://api.servicesessentials.ibm.com/v1` and clear stale exact URL overrides unless `-KeepExactChatCompletionsUrl` is passed.

## Architecture

The proxy binds to `127.0.0.1` only. `src/index.mjs` reads upstream environment configuration through `src/upstream.mjs`, parses the optional `--port` argument (default `8787`), and constructs the HTTP server from `src/server.mjs`.

`createProxyServer` in `src/server.mjs` owns routing, upstream calls, response serialization, request-size enforcement (10 MiB), and request metadata logging. It exposes:

- `GET /health` for local readiness checks.
- `GET /v1/models`, an empty OpenAI-shaped model list for client compatibility.
- `POST /v1/responses`, translating OpenAI Responses API payloads to upstream Chat Completions.
- `POST /v1/messages`, translating Anthropic Messages API payloads to upstream Chat Completions.

Both POST routes send `Authorization: Bearer <IBMICA_API_KEY>` upstream. Non-streaming requests translate a Chat Completions response back into the caller's native response shape. Streaming requests parse upstream Chat Completions SSE frames and emit the corresponding Responses or Anthropic SSE event sequence. An upstream stream must terminate with `[DONE]`; malformed frames or premature termination are surfaced as stream errors rather than as successful completion events.

Translation is intentionally split by caller protocol:

- `src/translate.mjs` handles OpenAI Responses requests and response objects. It supports developer/system/user messages, text and image inputs, and function tool calls plus continuations. Unsupported input types produce OpenAI-style 400 compatibility errors.
- `src/anthropic.mjs` handles Anthropic Messages requests and message objects. It maps system content, text, tools, tool-use history, tool results, and Anthropic streaming events. Unsupported Anthropic roles or content produce Anthropic-style 400 errors.

The upstream protocol is always Chat Completions. Preserve the explicit compatibility failures when adding protocol support: unsupported client features should not be silently discarded. The tests in `test/` exercise translators and the server using injected `fetchImpl` stubs; no network credential is needed for the normal suite. PowerShell tests cover the Codex launcher’s missing-key behavior and the health polling deadline implemented in `scripts/health-check.psm1`.

## Client integration

Codex and Claude Code use different local protocol paths, although both are translated to the same upstream Chat Completions endpoint:

- **Codex:** configure the provider base URL as `http://127.0.0.1:<port>/v1`. Codex calls `POST /v1/responses`; `src/translate.mjs` converts OpenAI Responses input to Chat Completions. Do not set `wire_api = "chat"`. When starting Codex directly rather than through `scripts/start-codex.ps1`, set `NO_PROXY` (and `no_proxy`) to include `localhost,127.0.0.1,::1`, or Codex may route the loopback request through its network proxy and fail with `403 Connect failed`. The launcher adds these addresses automatically.
- **Claude Code:** set `ANTHROPIC_BASE_URL` to `http://127.0.0.1:<port>` without `/v1`. Claude Code calls `POST /v1/messages`; `src/anthropic.mjs` converts Anthropic Messages input to Chat Completions. Configure all Claude model environment variables to the upstream model name.

See `README.md` for the exact Codex and Claude Code configuration snippets.
