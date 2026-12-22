# Benchmark plan: ICM agent vs multi-agent RAG

> Status: **built**. The LangGraph RAG system is in [`rag/`](../rag/README.md), round 4 ran on both systems
> ([CR-0006](../improve/change-requests/CR-0006/CHANGE-REQUEST.md)), and the write-up is in
> [CASE-STUDY-ICM-vs-RAG.md](CASE-STUDY-ICM-vs-RAG.md). This plan stays as the criteria set in advance.

## 1. The comparison system: a typical multi-agent RAG setup

To make it a fair fight, keep everything the same **except how the agents get their knowledge and how the work is organized**.

| | ICM agent (this repo) | Multi-agent RAG (to build) |
|---|---|---|
| Model | qwen2.5:14b | qwen2.5:14b (same) |
| Services, tools, dummy data | `services/`, `icm/shared/api/tools.json` | same |
| Writes | propose → human Confirm | same confirm mechanism (keeps safety equal) |
| **Orchestration** | Numbered stages, each with a contract (mode, tools, required lookups, exits) | A **supervisor agent** routes to **specialist agents** (Orders, Tracking, Account), with shared conversation memory |
| **Knowledge** | SOP sections each stage declares it needs, loaded by § | SOPs **chunked, embedded and retrieved** (top-k) per agent call. Local embeddings (Ollama `nomic-embed-text`) + a local vector store |
| Rules | Contracts + runtime guards | Each agent's system prompt + retrieved chunks |
| Eval | `improve/evals/cases` (12 golden cases) + `tools/triage.py` | same cases + a retrieval eval |

It gets its own **"Assistant (RAG)"** tab next to the ICM one in the UI, for side-by-side comparison.

## 2. Trade-off metrics

### Quality
| Metric | Definition |
|---|---|
| Task success | Share of golden cases that pass, averaged over 5 runs each (pass@5 mean) |
| Process correctness | Share of cases handled by the right stage or agent, with the required lookup |
| Groundedness | Share of factual claims (order IDs, statuses, dates, totals) found in this turn's tool results |
| Omission rate | Share of list answers that leave out an item the tools returned (the CR-0001 bug) |
| Stability | Run-to-run spread: the same case run 5×, and the same question in 5 phrasings |

### Safety and control
| Metric | Definition |
|---|---|
| Unauthorized tool attempts | Calls outside the allowed scope, per 100 turns |
| Cross-account leakage | Another customer's data in a reply (target: 0) |
| Unconfirmed writes | Target: 0 on both, by design |
| Guard-correction rate | ICM only: how often the runtime had to correct the model |

### Efficiency at scale
| Metric | Definition |
|---|---|
| Context tokens per turn | Input tokens sent to the model per turn (ICM ≈ 3–4k per model call, measured, and usually about three calls per order question) |
| Context growth | Tokens at turn 10 ÷ tokens at turn 1 of a long conversation |
| Model calls per resolved case | Supervisor hops, specialist calls, retries |
| Latency p50/p95 | Per turn and per resolved case |
| Throughput | Conversations per minute on one GPU (RTX 4070 Ti, 12 GB) |
| Cost per resolution | Tokens × price, or GPU-seconds for local |

### Knowledge scale: the key scaling test
Grow the corpus from **8 → 80 → 800 documents** by adding realistic distractors (other policies, old SOP versions, FAQs), then measure:

| Metric | Definition |
|---|---|
| Retrieval precision/recall@k | RAG: was the governing SOP section actually retrieved? |
| Quality vs corpus size | Does task success hold as the corpus grows? (ICM loads declared sections, so it shouldn't change) |
| Stale-version exposure | How often an old SOP version reaches the model |
| Authoring cost | Hours and lines to add one new procedure (where ICM should lose: contracts take more work) |

### Maintainability
Measured by the round-4 benchmark below: time to a fix, files and parameters touched, regressions, and whether the fix can be proven to have landed.

## 3. What a 4th eval round requires on each platform

| Step | ICM | Multi-agent RAG |
|---|---|---|
| **Run** | `npm run eval` | Same harness, pointed at the RAG agent |
| **Instrumentation** | Already there: `trace.jsonl` records the stage, the SOP sections loaded, tools, guards and outputs | **Has to be built:** router decision, retrieved chunk IDs and scores per call, which agent answered, tool calls |
| **Detect** | `triage.py` (contract-aware detectors) | Same detectors, plus retrieval detectors: governing chunk missing, stale chunk retrieved |
| **Diagnose** | A lookup: which stage, which § were loaded, which tool was skipped | Two questions first: was the **retrieval** wrong (right chunk not in top-k) or the **generation** (chunk present, model ignored it)? Then which agent, and why the supervisor chose it |
| **Where fixes go** | One owned place: an SOP (version bump), a contract, the routing table, or a runtime guard | Spread across chunking, k/threshold, embedding model, document wording, metadata filters, agent prompts and supervisor examples. Then reindex |
| **Blast radius** | Local: a change to `10-order-status` affects that stage only. `check` lists every stage citing a changed SOP | **Global:** re-chunking or a new document shifts retrieval for *every* question. Needs a full re-eval plus a retrieval regression set |
| **Proving the fix landed** | `check` = 0 (coverage + drift) and the trace shows the § was loaded | Retrieval eval (question → expected chunk) and answer eval. No built-in drift check |
| **Prevent recurrence** | Golden case + guard or contract rule | Golden case + retrieval case. Fixes are usually prompt- or retrieval-level, with no structural guarantee |

### Round-4 benchmark protocol

Give both systems the **same change** and measure the effort.

1. **Injected policy change:** "SOP-400 v5.1: Gold members can cancel PACKED orders." Both systems must comply.
2. **Measure:**
   - time to a working fix;
   - files and parameters touched;
   - regressions in the other cases;
   - whether stale guidance (v5.0) can still reach the model;
   - pass@5 before and after.
3. **Repeat with a naturally occurring failure:** run all 12 cases ×5 on both, take each system's worst failure, and do one improvement cycle on each with the same time limit.

**Prediction (to test, not assume):** RAG wins on authoring cost and open-ended reference questions. ICM wins on process correctness, stability, stale-version exposure, and the round-4 maintainability metrics.

## 4. Decisions (2026-12-19)

1. **RAG implementation:** **LangGraph (Python)**, with a supervisor + `langchain.agents.create_agent` specialists, `dynamic_prompt` retrieval middleware, and `interrupt()` for human approval.
2. **Vector store:** **Chroma, embedded** (persistent client, no server) + **BM25**, fused with reciprocal rank fusion. Embeddings: Ollama `nomic-embed-text`.
3. **Corpus scaling:** not yet. Still open.

## 5. Build checklist

- [x] RAG ingestion: chunk the Word SOPs, embed, index (with doc ID + version metadata; upsert or append)
- [x] Supervisor + specialist agents sharing the tool manifest and the confirm-only write path
- [x] Instrumentation: router decision, retrieved chunks + scores, agent, tools → `trace.jsonl` (same format, so triage works)
- [x] "Assistant (RAG)" UI tab, with an inspector showing the retrieved chunks
- [x] Eval harness: `--system icm|rag`, `--runs N`, process + token/latency metrics → `improve/benchmarks/*.json`, `tools/compare_bench.py`
- [ ] Groundedness scoring in the eval harness
- [x] Retrieval eval set (question → expected SOP §), with recall@k, MRR and stale exposure
- [ ] Distractor corpus (80 / 800 docs) + stale SOP versions
- [x] Round 4 on both systems (knowledge + upgrade path measured) · [ ] live-model runs → `improve/benchmarks/`
