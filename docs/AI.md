# AI setup

All AI goes through `apps/api/app/services/llm/`. Business code builds a request and calls
`LLMService`; only `providers/` imports a vendor SDK (a test enforces this).

## Turn it on (Gemini)

1. Create an API key in Google AI Studio.
2. Pick a current text model and embedding model from Google's model list
   (https://ai.google.dev/gemini-api/docs/models). Names change often, which is why there is
   no default in code.
3. Put them in the repo-root `.env` and restart the API:

```
LLM_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_MODEL=...
GEMINI_EMBEDDING_MODEL=...
```

4. Open **Integrations**. As an admin you'll see the AI section; click
   **Test AI connection**. It sends one tiny prompt and shows latency and tokens.

The API key stays on the server. The browser never sees it, and the status endpoint only
reports setting *names* that are missing, never values.

## Using Anthropic instead (optional)

Set `LLM_PROVIDER=anthropic`, `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`. Anthropic has no
embeddings API, so embeddings stay on Gemini (`GEMINI_API_KEY` + `GEMINI_EMBEDDING_MODEL`).
Using Claude Code to develop this project needs no Anthropic key here.

## Groq or OpenRouter as the main provider (optional)

Set `LLM_PROVIDER=groq` with `GROQ_API_KEY` and `GROQ_MODEL`, or `LLM_PROVIDER=openrouter` with
`OPENROUTER_API_KEY` and `OPENROUTER_MODEL`. Both are reached through their OpenAI-compatible chat API.
Embeddings stay on Gemini, as with Anthropic.

## Fallback providers

If `GROQ_API_KEY` and `GROQ_MODEL` are set, and the main provider is not Groq, Groq becomes a fallback
for answers; the same goes for OpenRouter. When the main provider is rate-limited, out of quota, timing
out or unavailable, the same request is sent to Groq, then to OpenRouter. Any other error (a rejected key,
a request the provider refuses) is reported at once, without trying the next one.

- **Only answers fall back, never embeddings.** Vectors from different models can't be compared, so
  indexing and search keep using the one embedding model.
- **Usage is recorded against the provider and model that actually answered**, so the usage panel
  shows when a fallback did the work. When every provider fails, the failure is recorded against the main
  provider.
- **The same code leaves through more doors.** A fallback receives the same question and code as the
  main provider would. Only configure providers you are willing to send code to (see "What leaves your
  machine" in [`SELF_HOSTING.md`](SELF_HOSTING.md)).
- The endpoints are settings, `GROQ_BASE_URL` and `OPENROUTER_BASE_URL`, defaulting to each provider's
  public API; change them only for a proxy or a compatible gateway you trust.

## What `LLMService` gives every feature

| Need | Call |
|---|---|
| Plain answer | `generate(request, ctx)` |
| JSON validated against a Pydantic model (one repair attempt) | `generate_structured(request, Model, ctx)` |
| Model calls our read-only tools, bounded steps | `run_tools(request, [Tool(...)], ctx)` |
| Embeddings, batched | `embed(texts, "document" \| "query", ctx)` |

Built in: per-call timeout (`LLM_TIMEOUT_SECONDS`), retries with backoff on rate limits,
timeouts and 5xx (`LLM_MAX_ATTEMPTS`), and one `llm_usage` row per operation
(provider, model, tokens, latency, ok/error). Prompts and replies are never stored.

Two optional cost controls sit here too, so every feature gets them (`docs/USAGE.md`): a workspace's
daily **token budget** (`AI_ORG_DAILY_TOKEN_LIMIT`, reserved before each provider call and corrected
afterwards; refused with `LLMBudgetExhausted`) and a **cap on simultaneous calls** across all
processes (`AI_MAX_CONCURRENT_CALLS`, Redis; refused with `LLMBusy` after `AI_CALL_WAIT_SECONDS`).
`LLMBudgetExhausted` is a quota error and `LLMBusy` a rate limit, so callers already handle them.

A spent **daily quota** (for example the free tier's small daily request limit) is different from a
short rate limit: waiting minutes can't fix it, so it is **not retried**. Reviews, CI analyses and
AI search indexing fail at once with a clear message (the dependency map is already saved), and Ask and the connection test return a 429 that says
the same, including roughly when it resets if Google says. Fix it by waiting, turning on billing,
or switching `GEMINI_MODEL` to a model with a bigger allowance.

The **AI usage** section on the Analytics page shows calls, tokens and errors per feature and
model (`docs/USAGE.md`).

## Rules when writing prompts

- Anything from a repository, PR, issue or CI log goes through `untrusted(label, text)` and the
  system prompt includes `UNTRUSTED_CONTENT_NOTICE`.
- Tool handlers are our code. Model-supplied arguments are untrusted: validate them, keep
  handlers read-only and bounded.
- Nothing the model returns is ever executed or posted to GitHub without a human approving it.

## Where embeddings are used

Repository indexing and code search (`docs/INDEXING.md`) embed code with `GEMINI_EMBEDDING_MODEL`. Questions about code (`docs/ASK.md`) and pull request reviews (`docs/REVIEWS.md`) use `GEMINI_MODEL`.
Each embedding batch is recorded in `llm_usage` (feature `indexing`, `code_search`, `ask_retrieval`, `ask`, `issue_plan` or `review`).

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `gemini` | `gemini`, `anthropic`, `groq` or `openrouter` |
| `GROQ_API_KEY`, `GROQ_MODEL` | empty | Groq, as the main provider or a fallback |
| `GROQ_BASE_URL` | `https://api.groq.com/openai/v1` | Groq's OpenAI-compatible endpoint |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | empty | OpenRouter, as the main provider or a fallback |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | OpenRouter's OpenAI-compatible endpoint |
| `LLM_TIMEOUT_SECONDS` | 60 | per provider call |
| `LLM_MAX_ATTEMPTS` | 3 | calls per operation, retries included |
| `LLM_MAX_OUTPUT_TOKENS` | 4096 | default cap when a caller doesn't set one |
| `AI_ORG_DAILY_TOKEN_LIMIT` | 0 | tokens per workspace per UTC day; 0 is no budget |
| `AI_MAX_CONCURRENT_CALLS` | 0 | provider calls at once across all processes; 0 is no cap |
| `AI_CALL_WAIT_SECONDS` | 20 | wait for a free call slot before giving up as busy |
| `EMBEDDING_DIMENSIONS` | 768 | must match the pgvector column (added with indexing) |
| `WEBHOOK_DELIVERY_RETENTION_DAYS` | 7 | how long GitHub delivery ids are remembered |
