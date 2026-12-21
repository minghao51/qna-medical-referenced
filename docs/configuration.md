# Configuration Guide

All configuration options, environment variables, defaults, and security considerations.

For first-time setup, see `docs/quickstart.md`.

## Overview

The application uses [Pydantic BaseSettings](https://docs.pydantic.dev/latest/concepts/pydantic_settings/) for configuration management. Configuration is loaded from:

1. Environment variables (highest priority)
2. `.env` file in the project root (encrypted with [dotenvx](https://dotenvx.com))
3. `config/settings.yaml`
4. Default values defined in `src/config/settings.py`

**Environment variable names.** `Settings` is configured with `env_prefix="APP__"` and
`env_nested_delimiter="__"`, so each variable mirrors the nested settings path in upper case:
`llm.dashscope_api_key` → `APP__LLM__DASHSCOPE_API_KEY`, `api.api_keys` → `APP__API__API_KEYS`,
`storage.collection_name` → `APP__STORAGE__COLLECTION_NAME`. There is **no** legacy flat-name
mapping: names such as `DASHSCOPE_API_KEY`, `MODEL_NAME`, or `API_KEYS` are ignored; only the
`APP__…` form has any effect.

**Provider default.** `config/settings.yaml` ships `llm.provider: pydantic-ai`, which serves chat generation through the OpenCode Go endpoint with `mimo-v2.6-flash`. The judge defaults to the same provider with `longcat-2.0`. Embeddings remain on Qwen/DashScope because the frozen D11 index is bound to `text-embedding-v4`; `APP__LLM__DASHSCOPE_API_KEY` is therefore required. The Gemini, Qwen, and LiteLLM generation paths remain available as explicit overrides.

This project uses **dotenvx** for encrypted environment variable management. The `.env` file contains encrypted secrets and is safe to commit to version control.

See [`.context7/dotenvx-best-practices.md`](../.context7/dotenvx-best-practices.md) for complete dotenvx usage.

## Configuration Reference

### LLM Configuration

#### `APP__LLM__PROVIDER`
**Default:** `pydantic-ai` (set in `config/settings.yaml`)

Active LLM provider: `qwen`, `gemini`, `litellm`, or `pydantic-ai`.

**When to change:**
- Leave as `pydantic-ai` for the shipped OpenCode Go path (`mimo-v2.6-flash`)
- Set to `qwen` to use DashScope/Qwen and then provide `APP__LLM__DASHSCOPE_API_KEY`
- Set to `gemini` and provide `APP__LLM__GEMINI_API_KEY` for the fallback path

#### `APP__LLM__GEMINI_API_KEY` (fallback only)
**Default:** (empty string)

Google Gemini API key used when `llm.provider` is `gemini` or when a Gemini judge model is selected.

#### `APP__LLM__DASHSCOPE_API_KEY`
**Default:** (empty string)

Alibaba Dashscope API key for Qwen embeddings and index-time enrichment. Required because the frozen D11 index uses `text-embedding-v4`; also required when `llm.provider` or `judge_provider` is `qwen`.

**How to get it:**
1. Visit [Dashscope Console](https://dashscope-us.aliyuncs.com/)
2. Sign in with your Alibaba account
3. Navigate to API Keys section
4. Create a new API key
5. Copy the key and paste it into your `.env` file

**Security:**
- Never commit this key to version control
- Rotate keys periodically for production
- Use separate keys for development and production

#### `APP__LLM__MODEL_NAME`
**Default:** `qwen3.5-flash`

Qwen model used for index-time enrichment and any explicitly selected Qwen generation role. It is **not** the served chat model while `llm.provider` is `pydantic-ai`.

**Options:**
- `qwen3.5-flash` - Fast, cost-effective Qwen default for explicitly selected Qwen generation
- `qwen3.5-plus` - Balanced performance and quality
- `qwen-plus` - Higher quality
- `qwen-max` - Highest quality, slower

**When to change:**
- Use `qwen-plus` or `qwen-max` for complex medical queries requiring more accuracy
- Use `qwen3.5-flash` for faster responses when serving Qwen generation

#### `APP__LLM__PYDANTIC_AI_MODEL`
**Default:** `mimo-v2.6-flash`

OpenCode Go chat model used when `llm.provider` is `pydantic-ai` (the shipped default).

#### `APP__LLM__PYDANTIC_AI_BASE_URL`
**Default:** `https://opencode.ai/inference/go/openai/v1`

OpenCode Go OpenAI-compatible endpoint. Do not point this at the separate Console pay-as-you-go route without an explicit decision.

#### `APP__LLM__PYDANTIC_AI_API_KEY`
**Default:** (empty string)

OpenCode Go credential used by both the served chat model and the pydantic-ai judge. Required while `llm.provider` or `judge_provider` is `pydantic-ai`.

#### `APP__LLM__JUDGE_MODEL_LIGHT_PYDANTIC_AI` / `APP__LLM__JUDGE_MODEL_HEAVY_PYDANTIC_AI`
**Default:** `longcat-2.0` for both

OpenCode Go judge models used when `judge_provider` is `pydantic-ai`. The judge is intentionally a different model family from the served MiMo generator.

#### `APP__LLM__JUDGE_MAX_TOKENS`
**Default:** `16384`

Output cap for judge calls. LongCat is a reasoning family; the larger cap avoids truncated verdict structures.

#### `APP__LLM__EMBEDDING_MODEL`
**Default:** `text-embedding-v4`

Qwen model for generating text embeddings (vector representations).

**Note:** This should rarely need to be changed. Different embedding models have different vector dimensions, requiring re-indexing.

### Storage Configuration

#### `APP__STORAGE__COLLECTION_NAME`
**Default:** `medical_docs`

ChromaDB collection name for vector storage.

**When to change:**
- When you want to maintain separate document collections
- When A/B testing different indexing strategies
- When isolating test data from production data

**Example:**
```bash
# Development collection
APP__STORAGE__COLLECTION_NAME=medical_docs_dev

# Production collection
APP__STORAGE__COLLECTION_NAME=medical_docs_prod
```

#### `APP__STORAGE__DATA_DIR`
**Default:** `data/raw`

Directory for raw downloaded documents (HTML, PDF files).

**When to change:**
- When storing data on a separate volume or mount
- When working with multiple data sources

**Note:** This directory is created automatically if it doesn't exist.

#### `APP__STORAGE__CHROMA_PERSIST_DIRECTORY`
**Default:** `data/chroma-d11`

Directory for persistent ChromaDB vector storage (the frozen D11 index by default).

**When to change:**
- When storing vectors on faster storage (SSD)
- When using network-mounted storage for distributed deployments

**Important:** This directory contains the vector index. Losing it requires re-indexing all documents.

`VECTOR_DIR` still exists in Python as a backwards-compatible alias, but the environment variable to configure is `APP__STORAGE__CHROMA_PERSIST_DIRECTORY`.

### Chat Configuration

#### `APP__API__MAX_MESSAGE_LENGTH`
**Default:** `2000`

Maximum message length in characters.

**What it does:**
- Truncates messages exceeding this limit before sending to LLM
- Prevents token limit errors and excessive costs
- Roughly 500 tokens at default setting

**When to adjust:**
- Increase to `4000` for complex queries with more context
- Decrease to `1000` for faster responses and lower costs
- Set to `0` to disable truncation (not recommended)

### API Configuration

#### `APP__APP__ENVIRONMENT`
**Default:** `development`

Runtime environment name. Use `development` or `test` for local work, and `staging` or `production` for internet-exposed deployments.

Outside development/test, treat API keys as the default for any internal or privileged callers. If you expose a mostly anonymous public chat experience, keep the backend behind your own trusted proxy and rely on the anonymous chat limiter plus edge-layer controls rather than disabling rate limiting globally.

#### `APP__API__API_KEYS`
**Default:** (not set)

Comma-separated list of valid API keys for client authentication.

**Format:**
```bash
APP__API__API_KEYS=key1,key2,key3
```

**How clients use it:**
Clients must include the key in the `X-API-Key` header:
```bash
curl -X POST http://localhost:8000/chat \\
  -H "X-API-Key: key1" \\
  -H "Content-Type: application/json" \\
  -d '{"message": "Hello"}'
```

**When to set:**
- In development when testing authentication flow
- For internal dashboards, scripts, or privileged callers
- For any deployment where the backend is not strictly behind your own trusted frontend/proxy

**Security best practices:**
- Use long, random keys (32+ characters)
- Never reuse keys across applications
- Rotate keys regularly
- Use separate keys for different client types
- Store keys in dotenvx: `dotenvx set APP__API__API_KEYS "key1,key2"`

#### `APP__API__API_KEYS_JSON`
**Default:** (not set)

Optional JSON array of richer API key records. This supports stable key IDs, hashed secrets, and metadata for ownership or revocation.

**Format:**
```bash
APP__API__API_KEYS_JSON=[{"id":"frontend","key":"super-secret-key","owner":"web","role":"client","status":"active"}]
```

You may provide either `key` or a SHA-256 `hash`.

This is also the recommended format when you want stable key IDs or roles for a trusted demo/admin key.

#### `APP__API__CORS_ALLOWED_ORIGINS`
**Default:** local development origins

Comma-separated list of allowed frontend origins. For production, set this explicitly to the deployed frontend origin.

#### `APP__API__RATE_LIMIT_PER_MINUTE`
**Default:** `60`

Maximum number of requests allowed per minute per client.

**What it does:**
- Tracks requests by authenticated API key when present, otherwise by client IP
- Returns HTTP 429 (Too Many Requests) when exceeded
- Prevents API abuse and runaway costs

**When to adjust:**
- Set to `120` for interactive applications
- Set to `10` for strict rate limiting
- Set to `0` to disable rate limiting (not recommended for production)

#### `APP__API__ANONYMOUS_CHAT_RATE_LIMIT_PER_MINUTE`
**Default:** `12`

Maximum unauthenticated `POST /chat` requests allowed per minute for a single client IP.

**What it does:**
- Applies a tighter limit to the expensive LLM-backed chat endpoint
- Keys the bucket as `anon-chat:<client_ip>`; no anonymous browser cookie is issued
- The client IP is the connection address, or `X-Forwarded-For` / `X-Real-IP` when `APP__API__TRUST_PROXY_HEADERS=true`

**Caveats:**
- All users behind one NAT/shared IP share a single bucket, so raise the limit or add a shared frontend key for large shared networks
- Enabling `APP__API__TRUST_PROXY_HEADERS` without a trusted proxy lets callers spoof the header and rotate the bucket

#### `APP__API__RATE_LIMIT_BYPASS_KEY_IDS`
**Default:** empty

Comma-separated authenticated API key IDs that bypass the application rate limiter.

Use this for trusted internal or demo “master” keys defined through `APP__API__API_KEYS_JSON`.

#### `APP__API__RATE_LIMIT_BYPASS_ROLES`
**Default:** empty

Comma-separated API key roles that bypass the application rate limiter.

Use this only with `APP__API__API_KEYS_JSON`, since plain `APP__API__API_KEYS` values do not carry role metadata.

#### `APP__API__ANONYMOUS_BROWSER_COOKIE_NAME`
**Default:** `anon_browser_id`

**Deprecated and unused.** Anonymous `/chat` rate limiting is keyed by client IP, so no
anonymous browser cookie is issued or read. The setting is kept only so existing
configuration files still parse; changing it has no effect.

#### `APP__API__CHAT_SESSION_COOKIE_NAME`
**Default:** `chat_session_id`

Cookie name used for the server-issued anonymous chat session.

#### `APP__API__CHAT_SESSION_COOKIE_MAX_AGE_SECONDS`
**Default:** `2592000`

Lifetime of the anonymous chat session cookie in seconds. The default is 30 days.

#### `APP__API__CHAT_HISTORY_TTL_SECONDS`
**Default:** `2592000`

Retention window for file-backed anonymous chat history in seconds. Expired sessions are pruned during normal history reads and writes.

#### `APP__API__TRUST_PROXY_HEADERS`
**Default:** `false`

Whether to trust `X-Forwarded-For` and `X-Real-IP` when resolving the client IP address.
Anonymous `/chat` rate limiting is keyed by that address, so this flag directly controls
bucket identity.

**When to set:**
- Set to `true` only when the backend is behind your own trusted reverse proxy or load balancer
- Keep `false` for local development or direct internet exposure

### DeepEval Evaluation Configuration

The evaluation pipeline supports LLM-as-a-judge evaluation via DeepEval framework.

#### `APP__LLM__JUDGE_MODEL_LIGHT`
**Default:** `qwen3.5-35b-a3b`

Lightweight judge model for simple classification tasks (Clarity, Answer Relevancy).

**When to change:**
- Use for cost-sensitive evaluations
- Suitable for straightforward scoring tasks
- Approximately 15x cheaper than heavyweight model

#### `APP__LLM__JUDGE_MODEL_HEAVY`
**Default:** `qwen3.5-flash`

Heavyweight judge model for complex reasoning tasks (Factual Accuracy, Completeness, Clinical Relevance, Faithfulness).

**When to change:**
- Use for higher-quality evaluations on complex medical queries
- Better for nuanced clinical reasoning assessment
- Higher cost but more accurate judgments

#### `APP__LLM__JUDGE_TEMPERATURE`
**Default:** `0.0`

Temperature setting for judge models (0 = deterministic).

**What it does:**
- Controls randomness in judge model outputs
- 0.0 ensures consistent, reproducible scores
- Higher values (0.1-0.3) may be used for more nuanced evaluations

#### `APP__LLM__JUDGE_PROVIDER`
**Default:** `pydantic-ai` (set in `config/settings.yaml`)

Optional provider override for judge models (`qwen`, `gemini`, `litellm`, `pydantic-ai`).

### Running Evaluation with DeepEval

DeepEval answer-quality metrics are enabled per run through the `--include-answer-eval` CLI flag;
there is no environment variable or `--enable-deepeval` flag for it.

```bash
uv run python -m src.cli.eval_pipeline \
    --include-answer-eval \
    --top-k 5 \
    --dataset-path data/evals/golden_queries.json
```

### Cost Optimization

The default judge is OpenCode Go `longcat-2.0`, which is independent of the MiMo generator. The legacy Qwen tiering remains available only when the judge provider is explicitly set to `qwen`:
- Simple metrics (Clarity, Answer Relevancy): qwen3.5-35b-a3b (~15x cheaper)
- Complex metrics (Factual Accuracy, Completeness, Clinical Relevance, Faithfulness): qwen3.5-flash

Estimated cost: $0.70-2.10 per 100 queries.

### Retry Configuration

#### `APP__RETRY__MAX_RETRIES`
**Default:** `3`

Maximum number of retry attempts for failed LLM API calls.

**What it does:**
- Automatically retries transient failures (network errors, timeouts)
- Uses exponential backoff between retries
- Prevents temporary issues from causing user-facing errors

**Retry schedule:**
- Attempt 1: Immediate
- Attempt 2: After 1 second
- Attempt 3: After 2 seconds
- Attempt 4: After 4 seconds

**When to adjust:**
- Set to `0` to disable retries (fail fast)
- Set to `5` for more resilience in production
- Set to `1` for faster failure detection

#### `APP__RETRY__RETRY_DELAY`
**Default:** `1.0`

Initial retry delay in seconds before exponential backoff.

**Formula:**
```
delay = retry.retry_delay * (2 ^ attempt_number)
```

**When to adjust:**
- Increase to `2.0` for slower but more resilient retries
- Decrease to `0.5` for faster retries
- Set based on observed API recovery times

## Serving-Role Variable Inventory

This inventory records the variables that select or configure a serving role across
`config/settings.yaml`, `docker-compose.yml`, `.env.demo.example` and
`docker-compose.demo.yml`. It is documentation only: no file is generated from it and
there is no tooling behind it. `—` means the surface does not set the variable and the
value comes from `config/settings.yaml` (or the Pydantic default when YAML is silent).

| Variable | `config/settings.yaml` | `docker-compose.yml` | `.env.demo.example` / `docker-compose.demo.yml` | Consuming role |
|---|---|---|---|---|
| `APP__APP__ENVIRONMENT` | `development` | `production` | `production` (compose demo override) | Backend runtime mode; enables production auth and secret checks |
| `APP__LLM__PROVIDER` | `pydantic-ai` | `${…:-pydantic-ai}` | `pydantic-ai` | Generation: selects the chat provider (`qwen`, `gemini`, `litellm`, `pydantic-ai`) |
| `APP__LLM__JUDGE_PROVIDER` | `pydantic-ai` | `${…:-pydantic-ai}` | `pydantic-ai` | Judge: selects the evaluation judge provider |
| `APP__LLM__MODEL_NAME` | `qwen3.5-flash` | `${…:-qwen3.5-flash}` | `qwen3.5-flash` | Qwen generation fallback and index-time enrichment; not the default served chat model |
| `APP__LLM__QWEN_BASE_URL` | `https://dashscope-us.aliyuncs.com/compatible-mode/v1` | same default | same URL | Embedding and Qwen generation/judge endpoint |
| `APP__LLM__DASHSCOPE_API_KEY` | empty | empty | empty (operator fills) | Embedding (required for the frozen D11 index), Qwen generation/judge, index-time enrichment |
| `APP__LLM__EMBEDDING_MODEL` | `text-embedding-v4` | `${…:-text-embedding-v4}` | `text-embedding-v4` | Embedding: binds retrieval to the frozen D11 index |
| `APP__LLM__EMBEDDING_BATCH_SIZE` | `10` | — | — | Embedding and index build only |
| `APP__LLM__PYDANTIC_AI_BASE_URL` | `https://opencode.ai/inference/go/openai/v1` | same default | same URL | Generation and judge (pydantic-ai) endpoint |
| `APP__LLM__PYDANTIC_AI_MODEL` | `mimo-v2.6-flash` | `${…:-mimo-v2.6-flash}` | `mimo-v2.6-flash` | Generation: served chat model on pydantic-ai |
| `APP__LLM__PYDANTIC_AI_API_KEY` | empty | empty | empty (operator fills) | Generation and judge (pydantic-ai) credential |
| `APP__LLM__PYDANTIC_AI_TEMPERATURE` | `0.7` | — | — | Generation (pydantic-ai) |
| `APP__LLM__PYDANTIC_AI_MAX_TOKENS` | `2048` | — | — | Generation (pydantic-ai) output cap |
| `APP__LLM__PYDANTIC_AI_TIMEOUT_SECONDS` | `30.0` | — | — | Generation (pydantic-ai) request timeout |
| `APP__LLM__PYDANTIC_AI_STRUCTURED_OUTPUT_MODE` | `tool` | — | — | Generation (pydantic-ai) structured output mode |
| `APP__LLM__GEMINI_API_KEY` | empty | empty | empty | Generation and judge when `provider`/`judge_provider` is `gemini` |
| `APP__LLM__GEMINI_MODEL_NAME` | `gemma-4-31b-it` | `${…:-gemma-4-31b-it}` | `gemma-4-31b-it` | Generation and judge when `provider`/`judge_provider` is `gemini` |
| `APP__LLM__OPENROUTER_API_KEY` | empty | empty | empty | Generation and judge when `provider`/`judge_provider` is `litellm` |
| `APP__LLM__OPENROUTER_MODEL` | `google/gemma-4-31b-it` | — | — | Generation and judge when `provider`/`judge_provider` is `litellm` |
| `APP__LLM__LITELLM_MODEL` | empty | — | — | Generation and judge LiteLLM model override |
| `APP__LLM__JUDGE_MODEL_LIGHT_PYDANTIC_AI` / `…_HEAVY_PYDANTIC_AI` | `longcat-2.0` for both | `${…:-longcat-2.0}` for both | `longcat-2.0` for both | Judge light/heavy models on pydantic-ai |
| `APP__LLM__JUDGE_MODEL_LIGHT` / `…_HEAVY` | `qwen3.5-35b-a3b` / `qwen3.5-flash` | — | — | Judge light/heavy models on qwen fallback |
| `APP__LLM__JUDGE_MODEL_LIGHT_LITELLM` / `…_HEAVY_LITELLM` | `google/gemma-4-31b-it` for both | — | — | Judge light/heavy models on litellm fallback |
| `APP__LLM__JUDGE_MODEL_LIGHT_GEMINI` / `…_HEAVY_GEMINI` | `gemma-4-31b-it` for both | — | — | Judge light/heavy models on gemini fallback |
| `APP__LLM__JUDGE_TEMPERATURE` | `0.0` | — | — | Judge sampling temperature |
| `APP__LLM__JUDGE_MAX_TOKENS` | `16384` | `${…:-16384}` | `16384` | Judge output cap (LongCat reasoning headroom) |
| `APP__API__SESSION_SIGNING_SECRET` | Pydantic default `None` (not in YAML) | empty | empty (generated by `scripts/prepare_demo_env.py`, 64 hex chars) | API auth/session signing; requires ≥32 bytes in production |
| `APP__API__API_KEYS` | `null` | empty | — | API authentication: plaintext caller keys (alternative to JSON records) |
| `APP__API__API_KEYS_JSON` | `null` | empty | `[]` placeholder; generated with one bcrypt `operator` record matching `OPERATOR_API_KEY` | API authentication: hashed key records with ids/roles |
| `APP__API__RATE_LIMIT_PER_MINUTE` | `60` | `${…:-60}` | `30` *(differs — see open question)* | API rate limiter (authenticated principal bucket) |
| `APP__API__ANONYMOUS_CHAT_RATE_LIMIT_PER_MINUTE` | `12` | `${…:-12}` | `5` *(differs — see open question)* | Anonymous `POST /chat` limiter |
| `APP__API__RATE_LIMIT_BYPASS_KEY_IDS` | `""` | empty | empty | API rate limiter bypass allowlist by key id |
| `APP__API__RATE_LIMIT_BYPASS_ROLES` | `""` | empty | empty | API rate limiter bypass allowlist by role |
| `APP__API__CORS_ALLOWED_ORIGINS` | local dev origins | local dev origins | `${DEMO_ORIGIN}` (compose demo override; `DEMO_ORIGIN` in `.env.demo`) | API CORS for the browser frontend |
| `APP__API__TRUST_PROXY_HEADERS` | `false` | `${…:-false}` | `"true"` (compose demo override; behind Caddy) | Client-IP resolution for the rate limiter |
| `APP__RETRIEVAL__RETRIEVAL_OVERFETCH_MULTIPLIER` | `4` | `${…:-4}` | — | Retrieval at serve time |
| `APP__RETRIEVAL__MAX_CHUNKS_PER_SOURCE_PAGE` | `2` | `${…:-2}` | — | Retrieval at serve time |
| `APP__RETRIEVAL__MAX_CHUNKS_PER_SOURCE` | `3` | `${…:-3}` | — | Retrieval at serve time |
| `APP__RETRIEVAL__MMR_LAMBDA` | `0.75` | `${…:-0.75}` | — | Retrieval diversity at serve time |
| `APP__RETRIEVAL__RRF_SEARCH_MODE` | `rrf_hybrid` | `${…:-rrf_hybrid}` | — | Retrieval search mode at serve time |
| `APP__STORAGE__COLLECTION_NAME` | `medical_docs` | `${…:-medical_docs}` | `medical_docs` | Vector storage read by retrieval |
| `APP__STORAGE__CHROMA_PERSIST_DIRECTORY` | `data/chroma-d11` | `${…:-data/chroma-d11}` | `data/chroma-d11` | Frozen D11 vector index used by retrieval |
| `APP__PRODUCTION__PRODUCTION_PROFILE` | `baseline` | `${…:-baseline}` | `baseline` | Served retrieval profile selected at startup |
| `DEMO_ORIGIN` | not a settings field | — | `https://lab.example.com` (generated by `prepare_demo_env.py --origin`) | Compose demo input for CORS and the frontend `VITE_API_URL` build arg |
| `VITE_API_URL` | not a settings field | `${…:-http://localhost:8000}` (frontend build arg) | `${DEMO_ORIGIN}/api` (compose demo build arg) | Frontend transport base URL |
| `OPERATOR_API_KEY` | not a settings field | — | empty; generated plaintext key | Caddy ingress only; injected as `X-API-Key`; must match the bcrypt record in `APP__API__API_KEYS_JSON` |
| `CLOUDFLARE_TUNNEL_TOKEN` | not a settings field | — | empty | `cloudflared` tunnel container |
| `REGISTRY` / `IMAGE_TAG` | not settings fields | — | `ghcr.io/minghao51` / `latest` | Demo compose image selection for backend and frontend |

### Open question: demo rate limits

`.env.demo.example` sets `APP__API__RATE_LIMIT_PER_MINUTE=30` and
`APP__API__ANONYMOUS_CHAT_RATE_LIMIT_PER_MINUTE=5`, while `config/settings.yaml` and
`docker-compose.yml` default to `60` and `12`. The demo values are deliberate per the
template comment (every visitor shares one injected principal behind Cloudflare Access),
but the difference is recorded here as an **open owner question**; this document does not
resolve it.

## Example Configurations (Non-Default Values Only)

### Production
```bash
APP__APP__ENVIRONMENT=production
APP__LLM__PROVIDER=qwen
APP__LLM__DASHSCOPE_API_KEY=prod_key_secure_random
APP__LLM__MODEL_NAME=qwen-plus
APP__API__MAX_MESSAGE_LENGTH=4000
APP__RETRY__MAX_RETRIES=5
APP__RETRY__RETRY_DELAY=2.0
APP__API__RATE_LIMIT_PER_MINUTE=120
APP__API__API_KEYS_JSON=[{"id":"internal-dashboard","key":"replace-me","owner":"ops","role":"master","status":"active"}]
APP__API__RATE_LIMIT_BYPASS_KEY_IDS=internal-dashboard
APP__API__CORS_ALLOWED_ORIGINS=https://your-frontend.example.com
```

### Testing
```bash
APP__APP__ENVIRONMENT=test
APP__STORAGE__COLLECTION_NAME=medical_docs_test
APP__API__MAX_MESSAGE_LENGTH=1000
APP__API__RATE_LIMIT_PER_MINUTE=0
APP__RETRY__MAX_RETRIES=1
APP__RETRY__RETRY_DELAY=0.1
```

## Troubleshooting

### Backend fails to start in production

**Cause:** `APP__APP__ENVIRONMENT` is set to `staging` or `production` without configured API keys.

**Solution:** Set `APP__API__API_KEYS` or `APP__API__API_KEYS_JSON` before starting the API.

### "Empty response from Qwen API" error

**Cause:** API key is invalid or missing.

**Solution:**
1. Verify the key for the active provider is set: `dotenvx get APP__LLM__PYDANTIC_AI_API_KEY` (default provider), `dotenvx get APP__LLM__GEMINI_API_KEY` for Gemini, or `dotenvx get APP__LLM__DASHSCOPE_API_KEY` for Qwen/embeddings
2. Check the key is valid at the provider console
3. Ensure the key has not been rotated or revoked
4. Update the matching `APP__LLM__…_API_KEY` value in `.env`

### Rate limit errors during testing

**Cause:** `APP__API__RATE_LIMIT_PER_MINUTE` is too low for automated tests.

**Solution:** Set `APP__API__RATE_LIMIT_PER_MINUTE=0` in test environment to disable rate limiting.

### Slow responses

**Cause:** Model is too slow or retry delays are too long.

**Solutions:**
1. Use `APP__LLM__PYDANTIC_AI_MODEL=mimo-v2.6-flash` for faster responses on the default provider
2. Reduce `APP__RETRY__MAX_RETRIES` to fail faster
3. Reduce `APP__RETRY__RETRY_DELAY` for quicker retries
4. Check network latency to the selected provider endpoint

### "Collection not found" error

**Cause:** Vector index hasn't been built or `storage.collection_name` is wrong.

**Solutions:**
1. Run the ingestion pipeline to build the index:
   ```bash
   uv run python -m src.cli.ingest
   ```
2. Verify `APP__STORAGE__COLLECTION_NAME` matches the indexed collection
3. Check `APP__STORAGE__CHROMA_PERSIST_DIRECTORY` exists and contains index files

### High API costs

**Cause:** `APP__API__MAX_MESSAGE_LENGTH` is too high or expensive model is used.

**Solutions:**
1. Reduce `APP__API__MAX_MESSAGE_LENGTH` to truncate longer prompts
2. Use `APP__LLM__PYDANTIC_AI_MODEL=mimo-v2.6-flash` for the default chat path, or a cheaper explicit fallback model
3. Implement caching for common queries
4. Monitor usage and set up cost alerts

## Security Checklist

Before deploying to production, ensure:

- [ ] The provider API key (`APP__LLM__PYDANTIC_AI_API_KEY` for the default provider, `APP__LLM__GEMINI_API_KEY` for Gemini, or `APP__LLM__DASHSCOPE_API_KEY` for embeddings/Qwen) is set from environment variable, not in code
- [ ] `APP__APP__ENVIRONMENT` is set correctly for the deployment
- [ ] `APP__API__API_KEYS` or `APP__API__API_KEYS_JSON` is set for any internal/admin callers
- [ ] `APP__API__CORS_ALLOWED_ORIGINS` only includes trusted frontend origins
- [ ] `.env.keys` file is **NEVER** committed to version control
- [ ] `DOTENV_PRIVATE_KEY` is stored in secure vault (1Password, etc.)
- [ ] `APP__API__RATE_LIMIT_PER_MINUTE` is set to prevent abuse
- [ ] `APP__API__ANONYMOUS_CHAT_RATE_LIMIT_PER_MINUTE` is set for public chat deployments
- [ ] SSL/TLS is enabled for API endpoints
- [ ] API keys are rotated regularly
- [ ] Separate API keys for development and production

## Next Steps

- See `docs/architecture/overview.md` for system structure
- See `docs/architecture/rag-system.md` for ingestion and retrieval flow
- See `docs/testing/backend-tests.md` and `docs/testing/playwright.md` for test workflows
- See `docs/20260416-feature-flags.md` for feature flag configuration
- See `README.md` for the repo-level entrypoints
