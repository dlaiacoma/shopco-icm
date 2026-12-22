# Case study: ICM agent vs LangGraph multi-agent RAG

Two architectures, one platform. Both assistants run on the **same model** (qwen2.5:14b), the **same four services**,
the **same tool manifest**, the **same confirm-before-write rule** and the **same golden eval cases**. What differs is
**how each one gets its knowledge** and **how its work is organized**. Then both go through the same improvement round,
driven by user feedback.

| | ICM agent (`agent/`, `icm/`) | Multi-agent RAG (`rag/`) |
|---|---|---|
| Stack | TypeScript runtime + Markdown stage contracts | **LangGraph** `StateGraph` + **LangChain** `create_agent` specialists, Chroma + BM25 hybrid retrieval, Ollama embeddings, FastAPI |
| Orchestration | 12 numbered stages, each with a contract (mode, tools, required lookups, exits) | A supervisor routes every message to one of 4 specialists; shared thread memory |
| Knowledge | SOP **sections declared per stage** (`SOP-400 §3, §4.6`) | SOP **chunks retrieved per question** (top-k=6, reciprocal rank fusion) |
| Writes | `propose_action` → Confirm card → executor | Write tool → LangGraph `interrupt()` → Confirm card → resume |
| Process guarantees | Runtime guards (router mode, grounding, single-turn stages) | Constrained routing output (CR-0007). Otherwise the prompts |
| Tooling | `sop_to_icm.py check` (coverage, drift, unloaded rules) | `rag.eval_retrieval` (recall@k, stale exposure) |
| UI | ✦ Assistant (ICM) tab | ✦ Assistant (RAG) tab |
| Side by side | **⇄ Compare** tab: one question, both systems at once, with an agreement check | |

Architecture diagrams: [AGENTIC-VS-RAG.md](AGENTIC-VS-RAG.md) (concepts) · [rag/README.md](../rag/README.md) (the RAG build)

## Baseline measurements (in the repo)

| Measurement | Result | Source |
|---|---|---|
| RAG retrieval, BM25 only, k=4, 16 queries | **recall@4 8/16 (50%)**, MRR 0.36 | [`retrieval-eval-baseline-bm25.md`](../improve/change-requests/CR-0006/rag/retrieval-eval-baseline-bm25.md) |
| Notable misses | "Where are my running shoes?" retrieves SOP-200 but **not SOP-300 (Tracking)**. Paraphrases like "haven't arrived yet" miss the open-order definition | same |
| ICM coverage | Every SOP procedure step cited by a stage or excluded with a reason. 0 unloaded rules after round 4 | `python tools/sop_to_icm.py check` |
| Wiring tests (scripted model, no GPU) | ICM smoke ✅ · ICM guards ✅ · RAG graph (route → retrieve → tools → interrupt → confirm → write; ownership) ✅ | `npm run smoke`, `npm run test:guards`, `python -m rag.tests.test_graph` |

The BM25 numbers are a floor. With Ollama running, `python -m rag.ingest` adds `nomic-embed-text` vectors for hybrid retrieval, which should do better on paraphrases. Re-run `python -m rag.eval_retrieval` to measure it.

## Round 4: the same user feedback, applied to both systems

**Feedback:** *"I'm a Gold member and it hasn't even shipped. Why can't I cancel?"*
**Decision:** SOP-400 v5.1 §4.6: Gold members may cancel until an order ships. GUIDE-500 v1.8 updated to match. The Order Management API becomes tier-aware.

Full record: **[CR-0006](../improve/change-requests/CR-0006/CHANGE-REQUEST.md)**

```mermaid
flowchart TB
  FB["👎 Gold member feedback"] --> DEC["Policy decision<br/>SOP-400 v5.1 §4.6 · GUIDE-500 v1.8"]
  DEC --> API["Shared: tier-aware cancel API · seed · eval cases"]
  API --> ICM & RAG
  subgraph ICM ["ICM upgrade"]
    I1["recompile"] --> I2["check: 5 × DRIFT<br/>+ §4.6 loaded by no stage"]
    I2 --> I3["review 5 contracts<br/>(1 substantive: 40 adds §4.6)"]
    I3 --> I4["check: 0 problems"]
  end
  subgraph RAG ["RAG upgrade"]
    R1["re-ingest"] --> R2{"append or upsert?"}
    R2 -->|append| R3["stale v5.0 retrieved<br/>7 / 18 queries"]
    R2 -->|upsert| R4["stale 0, but §4.6<br/>not retrieved at k=4"]
    R4 --> R5["tune k 4 → 6 (global)<br/>§4.6 at rank 5"]
  end
```

### What each system needed

| | ICM | LangGraph RAG |
|---|---|---|
| **Signal of what's affected** | ✅ Automatic: `check` named 5 stages, and the new warning named the unloaded rule SOP-400 §4.6 | ❌ None built in. Found only through retrieval-eval cases someone writes |
| **Stale guidance** | Not possible: sources regenerated, versions checked | **7/18 queries** retrieved v5.0/v1.7 text with a naive append. **0** with upsert |
| **Does the new rule reach the model?** | Yes, once `40-cancel-check`'s scope includes §4.6 (the step `check` forced) | Not at k=4. Rank 5 at k=6 |
| **Changes beyond the shared ones** | 7 contracts (1 substantive, 4 version-only, 2 latent fixes found by the new warning) + coverage exclusions + 1 test | 1 config value (k=6) + 2 retrieval cases + a re-ingest |
| **Blast radius** | The named stages | Every question (k changes all context) |
| **Effort to apply** | Higher | **Lower** |
| **Effort to prove correct** | **Lower**: `check` = 0, trace shows §4.6 loaded | Higher: retrieval eval + full answer eval, and only for queries you thought of |

### Findings

1. **RAG is cheaper to change, ICM is cheaper to verify.** This is the trade-off the benchmark plan predicted, and it showed up in practice.
2. **Stale knowledge is an operational risk in RAG.** It depends on ingestion discipline (upsert by document, version metadata), not on the architecture. In ICM, the compiler and drift check rule it out.
3. **Scoped loading has its own failure mode.** ICM would also have missed §4.6: `40-cancel-check`'s declared scope didn't include it. The difference is that ICM can *detect* this statically. That's why `check` gained the "rules no stage loads" warning in this round, and it immediately found two older gaps.
4. **Tests are knowledge too.** `regression-cancel-packed` asserted the old policy and had to move to a Standard customer. Both systems share the eval suite, so both benefit.

## Round 5: the RAG system's own first improvement (CR-0007)

A live RAG session showed `route_fallback`: qwen2.5:14b produced no usable `route` tool call (1 of 4 routing decisions that day). The code silently sent the message to `order_status_agent`. This is the RAG counterpart of ICM's intake problems in rounds 2-3.

| | ICM's fix for its router (CR-0004) | RAG's fix for its supervisor (CR-0007) |
|---|---|---|
| Mechanism | Runtime guard: hold back + correct once | **Constrained decoding:** `with_structured_output(RouteDecision, method="json_schema")`, so an invalid decision can't be generated |
| Extra cost | 1 model call when it misbehaves | None |
| Checks the *choice* is right? | Partly (`ask_customer` backstop) | No, only that the output is valid |

Both systems now report **guard corrections / router fallbacks per 100 turns** in the benchmark, so how often each model needs rescuing is measured the same way. Details: [CR-0007](../improve/change-requests/CR-0007/CHANGE-REQUEST.md).

## Reproduce and finish the benchmark (live model)

```powershell
# one-time
pip install -r rag\requirements.txt; ollama pull nomic-embed-text
# each run
python -m services.run_services --reseed            # window 1
python -m rag.ingest; python -m rag.server          # window 2
cd agent
npm.cmd run eval -- --system icm --runs 3           # window 3
npm.cmd run eval -- --system rag --runs 3
cd ..; python tools\compare_bench.py                # side-by-side metrics table
python -m rag.eval_retrieval                        # hybrid retrieval numbers
```

Paste the `compare_bench.py` table into [CR-0006 §6](../improve/change-requests/CR-0006/CHANGE-REQUEST.md#6-live-model-results-run-on-the-rtx-4070-ti) and commit the files under `improve/benchmarks/` and `improve/evals/results/`.

### Still to do from the benchmark plan
- Distractor corpus (80 / 800 documents, plus old SOP versions) for the knowledge-scale test
- Groundedness scoring (claims vs tool results) in the eval harness
- A RAG improvement round driven by RAG's own live failures (the mirror of rounds 1-3)

## Round 6: making the comparison fair (CR-0008)

The first benchmark was partly measuring the setup, not the architectures. RAG asked Ollama for a 16,384-token window and ICM for none (so 4,096), which made Ollama reload the model 19 times in one day and cut ICM's prompt. **Timings and ICM answers recorded before CR-0008 shouldn't be compared with later runs.** Details: [CR-0008](../improve/change-requests/CR-0008/CHANGE-REQUEST.md).
