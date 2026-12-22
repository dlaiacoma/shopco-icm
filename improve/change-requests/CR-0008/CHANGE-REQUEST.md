# CR-0008 (both): the benchmark setup favoured neither system fairly

| | |
|---|---|
| **Status** | ✅ Shipped, and confirmed live on the RTX 4070 Ti on 2026-12-21 (section 4) |
| **Raised** | 2026-12-21, from the benchmark dashboard |
| **Affects** | `agent/src/llm.ts`, `rag/` (config, session, retrieval, ingest, tools), service URLs, triage and eval metrics |

## 1. What happened, and how sure we are

| Symptom | Cause | Evidence |
|---|---|---|
| Compare is slow: ICM took ~27 s there vs ~5 s alone | RAG asked for a 16,384-token window, ICM for none (Ollama used 4,096). Ollama reloads the model whenever that changes | **Confirmed.** Server log: 19 reloads with `reason="runner options changed"` on 2026-12-21, each 2-4 s for the start alone |
| | At 16,384 the model doesn't fit on the GPU | **Confirmed.** `offloaded 43/49 layers`; 11.6 GiB needed, 9.8 on the GPU. At 4,096: 49/49 |
| "What active orders do I have?" left out SO-240190 | ICM's 4,228-token prompt was cut to 2,050 | **Cut confirmed.** `truncating input prompt limit=2050 prompt=4228`. That it caused the missing order is likely, not proven |
| Not noticed before | In six more ICM model calls the window filled up while the model was writing, so older context was dropped | **Confirmed.** `context shift`, `truncated = 1`, six times |
| RAG order lookups take ~2.2 s vs 3-6 ms for ICM | `localhost` tries IPv6 first; the services listen on IPv4 only | **Fix confirmed.** After the change the same lookups take 3-15 ms. Address and connection reuse changed together, so their shares weren't separated |

`OLLAMA_CONTEXT_LENGTH` was never picked up: the log shows it as 0 at every start in the logs (Dec 18-21).

## 2. Change

| Area | Change |
|---|---|
| Context size | One setting, `LOCAL_NUM_CTX` (default 8192), sent with every request by both agents. ICM moved to Ollama's native `/api/chat`, because the OpenAI-style endpoint takes no context size. Reply limit is now 1,200 tokens for both |
| Embeddings | Run on the CPU (`RAG_EMBED_NUM_GPU=0`), so they don't push the chat model off the GPU |
| Service calls | `127.0.0.1` in place of `localhost`, and RAG reuses one HTTP client |
| Detection | Every model call logs `load_ms`, and `truncated` when the prompt didn't fit. New triage detector `prompt_truncated`; new benchmark rows for model load time and cut-off prompts |
| Timing | RAG traces now use millisecond timestamps, like ICM's |

**Why 8,192:** the largest prompt so far was 4,228 tokens, plus up to 1,200 for the reply. A long conversation can still outgrow it, which is now flagged instead of silent.

## 3. Tests (no GPU)

`npm run test:llm`, `python -m rag.tests.test_settings`, smoke, guards, the RAG graph test, `check` and the type check all pass. `test_settings` fails if the two agents' default context sizes ever differ.

## 4. Live check

Restart both agents, then ask "What active orders do I have?" twice in Compare.

- `ollama ps` shows qwen2.5:14b with CONTEXT 8192 and 100% GPU
- the ICM answer includes SO-240190
- RAG order lookups in the trace take milliseconds
- no new `runner options changed` lines in Ollama's `server.log`

**Result, 2026-12-21 21:21-21:23 (4 conversations):** context 8192, 49/49 layers on the GPU, no reloads after the first load (`load_ms` 3-12), RAG lookups 3-15 ms, no cut-off prompts, and ICM's active-orders answer includes SO-240190.

Results recorded before this change shouldn't be compared with later ones.
