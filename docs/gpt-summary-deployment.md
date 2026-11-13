# GPT building summaries on Vercel

The browser calls the same-origin `POST /api/building-summary` endpoint with the selected NYC BIN. The server retrieves the official records and sends the bounded evidence to OpenAI; the browser never receives the OpenAI key. Published active/resolved states and source coverage remain separate from the model's explanation. If the server is unconfigured or unavailable, the existing source-backed review remains available and the interface identifies that GPT could not run.

## Configure the key

In the existing Vercel project, add `OPENAI_API_KEY` as a **sensitive server environment variable** for Production and, if desired, Preview. Use Vercel's project settings or the interactive `vercel env add OPENAI_API_KEY production` prompt. Do not put the key in source code, chat, a `VITE_*` variable, or a browser configuration file. Set `OPENAI_MODEL` only to a model available to that OpenAI project. `NYC_APP_TOKEN` is optional for NYC Open Data requests.

Redeploy after changing production variables so the function receives the new environment. Vercel documents [environment variable scopes](https://vercel.com/docs/environment-variables) and [function duration configuration](https://vercel.com/docs/functions/configuring-functions/duration). The function's `maxDuration` is configured to 300 seconds; the service also applies its own shorter request limits. Hosting needs a Vercel plan/runtime supporting that duration. The service’s cache, concurrency limit, and hourly request allowance are local to one function process; they are not a global quota across Vercel instances. Configure the OpenAI project’s usage controls before enabling the key on a public deployment.

For local development, add the server variables to the repository-root `.env.local`, preserving any existing variables, then restart `npm run dev`. This file is Git-ignored. The Vite configuration loads only the named server variables into the Node process and mounts the same middleware used by the Vercel function. Do not use a `VITE_` prefix for secrets. The Vite preview server also mounts this endpoint.

## Deployment inputs

- `api/building-summary.js`: Vercel Node function entry point.
- `server/building-summary.mjs`: server-only record retrieval and GPT integration.
- `client/tools/buildingSummaryApi.js`: local dev/preview middleware plugin.
- `client/src/explorer/nyc-api.js`, `building-review.js`, and `record-summary.js`: shared evidence normalization used by the server.

The deployment upload allowlist must include the API entry point, its server module, and the Vite plugin as well as the existing client sources. Keep `.env*`, `node_modules`, reports, and multi-gigabyte city asset banks excluded. The existing Vercel configuration serves the city banks from the pinned external asset origin; no GPU processing runs in the summary function.

## Verification

Without `OPENAI_API_KEY`, a request should return a structured not-configured error, and the browser should retain its ordinary record review. With a configured key, verify a known BIN returns a GPT-labeled summary with source evidence; inspect the displayed coverage rather than interpreting API failures as zero violations. Do not report GPT as live until a real authorized request succeeds on the deployed function.

Browser regression fixtures intercept `/api/building-summary` with a synthetic response so routine address, rating, mobile, and map checks cannot spend OpenAI credits. GPT behavior has separate mocked checks. Live OpenAI verification is an explicit deployment check, not part of the ordinary regression suite.
