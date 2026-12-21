# CR-0007 (RAG): the supervisor's routing silently falls back

| | |
|---|---|
| **Status** | ✅ Shipped to the LangGraph RAG agent. The rest of this record is the RAG system's own first improvement round, the mirror of ICM rounds 1-3 |
| **Raised** | 2026-12-21, from a live session (qwen2.5:14b, Ollama), spotted in the trace |
| **Owner** | RAG maintainer |
| **Affects** | `rag/graph.py` (supervisor), `rag/retrieval.py` + `rag/ingest.py` (vector scores), triage and eval metrics |

## 1. What happened

```jsonc
{"type": "user",           "stage": "supervisor", "text": "hi"}
{"type": "llm",            "stage": "supervisor", "usage": {"input_tokens": 331, "output_tokens": 29}}
{"type": "route_fallback", "stage": "supervisor", "text": ""}                 // ← 29 tokens out, no usable route call
{"type": "route",          "stage": "order_status_agent", "to": "order_status_agent"}
{"type": "retrieval", …6 chunks, ~780 tokens…}
{"type": "reply",          "stage": "order_status_agent", "text": "Hello Maria! How can I help you today with your orders?"}
```

The reply looked fine. But the supervisor's decision **never happened**: qwen2.5:14b emitted 29 tokens that weren't a valid `route` tool call, so the code fell back to `order_status_agent`. That cost a wasted retrieval and specialist call. More importantly, any request can land in the wrong specialist **with no visible error**. For example, "Where are my running shoes?" would go to Order Status instead of Tracking.

Across the live RAG sessions on 2026-12-21: **4 routing decisions, 1 fallback (25%)**.

Evidence: [`evidence/live-run-2026-12-21-C-1001-319318/`](evidence/live-run-2026-12-21-C-1001-319318/) · triage: [`evidence/triage.txt`](evidence/triage.txt)

## 2. Diagnosis

| Question | Finding |
|---|---|
| Was the router prompt clear? | Yes: five options, and "respond" for greetings |
| Did the model have the tool? | Yes: `bind_tools([route])` |
| Why no call? | Tool calling through Ollama's OpenAI-style interface is **best-effort** with a 14B model. Nothing forces the output to be a tool call, so sometimes it writes the call as text or writes nothing usable |
| Did anything notice? | Only the trace. There was no detector, eval metric or UI signal |

**Bucket:** model limitation (router), compounded by **silent degradation** in the RAG code's fallback.

This is the RAG counterpart of ICM's CR-0002/CR-0004: in both systems the router "should" route, and a small model sometimes doesn't. ICM's answer was a runtime guard (hold back the reply, correct the model once). The idiomatic LangChain answer is to **constrain the output format** so an invalid decision can't be produced in the first place.

## 3. Change

| File | Change |
|---|---|
| `rag/graph.py` | The supervisor returns a **`RouteDecision`** (Pydantic: `next` ∈ 5 values, optional `reply`) via `model.with_structured_output(RouteDecision, method="json_schema", include_raw=True)`. With Ollama this is **constrained decoding**: the JSON schema goes to the server as `format`, so the model can only emit a valid decision. `RAG_ROUTER=structured\|tools` (default: `structured` for local models, `tools` for Claude) |
| `rag/graph.py` | The fallback stays as a last resort, but is now logged with `router_mode` |
| `rag/retrieval.py`, `rag/ingest.py`, `rag/config.py` | The Chroma collection uses **cosine** distance (was the default squared L2, which produced negative "similarities" like `-0.013` in the trace). `rag.ingest` detects the old metric and rebuilds the collection. Ranking was never affected (fusion uses rank) |
| `rag/testing.py` | The scripted model supports `with_structured_output`, so the router can be tested without a GPU |
| `tools/triage.py` | New detector: `route_fallback` |
| `agent/test/eval.ts`, `tools/compare_bench.py` | New metric for **both** systems: *guard corrections / router fallbacks per 100 turns* (ICM guards + RAG fallbacks) |

Diff: [`diff-rag.patch`](diff-rag.patch)

## 4. Verification

| Check | Result |
|---|---|
| `python -m rag.tests.test_graph`: greeting answered by the supervisor via `RouteDecision(next="respond")`, **no retrieval or specialist call** | ✅ |
| Unusable router output → `route_fallback` logged with `router_mode=structured` | ✅ |
| `router_mode=tools` (Claude path) still routes | ✅ |
| `ChatOllama(...).with_structured_output(RouteDecision, method="json_schema")`, schema restricts `next` to the 5 values | ✅ (constructed and inspected) |
| Existing RAG flows (cancel with interrupt + confirm, ownership guard) | ✅ |
| **Live model:** re-run `npm.cmd run eval -- --system rag --runs 3` and compare *router fallbacks per 100 turns* and `cr0004-greeting-stays-in-intake` with the CR-0006 run | *pending* |

## 5. Comparison with ICM's equivalent fix

| | ICM (CR-0004) | RAG (CR-0007) |
|---|---|---|
| Problem | Intake chatted instead of routing | Supervisor emitted no usable route |
| Fix | **Runtime guard**: hold back the text reply, correct the model once; `ask_customer` backstop | **Constrained output**: the JSON schema makes an invalid decision impossible to generate |
| Cost | One extra model call, only when the model misbehaves | None (same single call) |
| Coverage | Any rule that can be expressed over the trace | Only the router's *output format*. It doesn't check whether the chosen agent is the *right* one |
| Lesson | Both are "capability removal": make the wrong output impossible instead of asking nicely. Constrained decoding is the cheapest form when the decision fits a schema |

## 6. After upgrading (on your machine)

```powershell
Get-Process python -ErrorAction SilentlyContinue | Stop-Process -Force   # the RAG server holds the Chroma files
python -m rag.ingest              # prints "rebuilding with cosine" once
python -m rag.server              # (or start-all.ps1)
```
