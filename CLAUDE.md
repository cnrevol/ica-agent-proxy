# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Runtime and commands

This is an ESM Node.js project that deliberately uses only Node built-ins. Use Node.js 18+ (built-in `fetch` is required). There is no build step, dependency-install step, or lint command defined in `package.json`.

```powershell
# Start the loopback-only proxy (requires IBMICA_API_KEY in the environment)
node .\src\index.mjs --port 8787

# Start Codex through the launcher; it starts the proxy, waits for /health, then stops it on exit
.\scripts\start-codex.ps1
.\scripts\start-codex.ps1 -Port 8787 -Model gpt-5.6-terra-dzus

# Run all JavaScript tests
npm test

# Run one JavaScript test file
node --test test\server.test.mjs
node --test test\translate.test.mjs
node --test test\anthropic.test.mjs
node --test test\sse.test.mjs

# Run PowerShell checks
powershell -NoProfile -ExecutionPolicy Bypass -File test\health-check-deadline.ps1
npm run test:launcher

# With a running local proxy and IBMICA_API_KEY, validate direct and proxied live calls
node .\scripts\validate-live.mjs
```

`validate-live.mjs` uses the same upstream configuration module as the proxy entry point. The process entry point requires `IBMICA_API_KEY`. By default `src/upstream.mjs` builds `https://api.servicesessentials.ibm.com/v1/chat-models/chat/completions` from `IBMICA_BASE_URL` (default `https://api.servicesessentials.ibm.com`), `IBMICA_API_PATH` (default `/v1`), and `IBMICA_CHAT_COMPLETIONS_PATH` (default `/chat-models/chat/completions`). `IBMICA_CHAT_COMPLETIONS_URL` supplies a full exact endpoint and takes precedence. `IBMICA_REQUEST_TIMEOUT_MS` is optional and defaults to `120000`; it must be a positive safe integer or startup fails. `IBMICA_INCLUDE_STREAM_USAGE` is optional and defaults to `false`; set it to `true` or `1` only when the upstream gateway accepts Chat Completions stream usage options.

## Architecture

The proxy binds to `127.0.0.1` only. `src/index.mjs` reads environment configuration, parses the optional `--port` argument (default `8787`), and constructs the HTTP server from `src/server.mjs`.

`createProxyServer` in `src/server.mjs` owns routing, upstream calls, response serialization, request-size enforcement (10 MiB), and request metadata logging. It exposes:

- `GET /health` for local readiness checks.
- `GET /v1/models`, an empty OpenAI-shaped model list for client compatibility.
- `POST /v1/responses`, translating OpenAI Responses API payloads to upstream Chat Completions.
- `POST /v1/messages`, translating Anthropic Messages API payloads to upstream Chat Completions.

Both POST routes send `Authorization: Bearer <IBMICA_API_KEY>` upstream. Non-streaming requests translate a Chat Completions response back into the caller's native response shape. Streaming requests parse upstream Chat Completions SSE frames and emit the corresponding Responses or Anthropic SSE event sequence. An upstream stream must terminate with `[DONE]`; malformed frames or premature termination are surfaced as stream errors rather than as successful completion events. Requests have an optional `IBMICA_REQUEST_TIMEOUT_MS` deadline (default `120000`) and cancel upstream work when the client disconnects. Streaming usage collection is opt-in through `IBMICA_INCLUDE_STREAM_USAGE`; when disabled or unavailable, Anthropic stream responses report required usage as `0` and Responses stream responses omit `usage`. Logs contain safe lifecycle metadata only - never headers, bodies, queries, authorization values, or keys.

Translation is intentionally split by caller protocol:

- `src/translate.mjs` handles OpenAI Responses requests and response objects. It supports developer/system/user messages, text and image inputs, and function tool calls plus continuations. Unsupported input types produce OpenAI-style 400 compatibility errors.
- `src/anthropic.mjs` handles Anthropic Messages requests and message objects. It maps system content, text, tools, and Anthropic streaming events. Anthropic tool-use history becomes native Chat Completions assistant `tool_calls` followed by adjacent `tool` result messages before any later user text, not Observation text. Unsupported Anthropic roles or content produce Anthropic-style 400 errors.

The upstream protocol is always Chat Completions. Preserve the explicit compatibility failures when adding protocol support: unsupported client features should not be silently discarded. The tests in `test/` exercise translators and the server using injected `fetchImpl` stubs; no network credential is needed for the normal suite. PowerShell tests cover the Codex launcher’s missing-key behavior and the health polling deadline implemented in `scripts/health-check.psm1`.

## Client integration

For Codex, point the provider base URL to `http://127.0.0.1:<port>/v1`; it must use the Responses protocol, not `wire_api = "chat"`. For Claude Code, set `ANTHROPIC_BASE_URL` to `http://127.0.0.1:<port>` and configure its model environment variables to the upstream model name. See `README.md` for the exact Codex and Claude Code configuration snippets.
