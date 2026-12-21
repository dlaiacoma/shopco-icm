# CR-0006: Gold members can cancel orders until they ship (one policy change, two architectures)

| | |
|---|---|
| **Status** | ✅ Shipped to both systems: ICM agent and LangGraph RAG agent |
| **Raised** | 2026-12-19, round-4 benchmark (see [`docs/BENCHMARK-PLAN.md`](../../../docs/BENCHMARK-PLAN.md) §3) |
| **Trigger** | Customer feedback (benchmark scenario): Gold members told "can't be cancelled" for an order that was packed but not shipped |
| **Owners** | Customer Care Ops (SOP-400, GUIDE-500), Order Management API team, ICM maintainer, RAG maintainer |

> This is the **injected policy change** from the benchmark plan, framed as customer feedback so both systems go
> through the same improvement loop. The numbers below were measured in the repo; the live-model results come
> from `npm run eval` (see §6).

## 1. The feedback

> 👎 *"I'm a Gold member and it hasn't even shipped. Why can't I cancel?"*
> (C-1003 Priya, order SO-240270, status PACKED)

Both assistants answered correctly **under the old policy**: SOP-400 v5.0 §3 says PACKED orders can't be cancelled. So the fix is a policy change, not a bug fix. Customer Care Ops decided:

> **SOP-400 v5.1 §4.6 (new):** Gold members may cancel an order up until it ships, including while it is PACKED. Standard and Silver members can cancel only while it is PLACED or PROCESSING. The eligibility check applies the customer's tier automatically.

## 2. Shared changes (identical for both systems)

| Layer | Change | Evidence |
|---|---|---|
| Knowledge | **SOP-400 v5.0 → v5.1** (§1, §3 table, new §4.6) and **GUIDE-500 v1.7 → v1.8** (lifecycle sentence, PACKED row) | [`diff-knowledge.patch`](diff-knowledge.patch) |
| API | **Order Management v1.1.0**: eligibility and cancel are tier-aware (reads the tier from the Address Service; fails closed to the stricter rule) | [`diff-api.patch`](diff-api.patch) |
| Dummy data | SO-240298: a PACKED order for a **Standard** member (C-1004), so the old rule still has a test | `services/seed.py` |
| Eval suite | **`regression-cancel-packed` encoded the old policy** (it used Priya, a Gold member) → moved to Tom (Standard). New **`cr0006-gold-cancel-packed`** must end with a cancel confirmation card | `improve/evals/cases/` |

> Tests are knowledge too. A policy change can turn a passing regression test into a wrong one.

## 3. Upgrading the ICM agent

| # | Step | What happened |
|---|---|---|
| 1 | `node tools/build_sops.js` → `python tools/sop_to_icm.py ingest apis` | Sources and tool manifest regenerated |
| 2 | `python tools/sop_to_icm.py check` | **5 DRIFT problems**: every stage citing SOP-400 (`40`, `41`) or GUIDE-500 (`00`, `10`, `20`). The new **"rules no stage loads"** warning listed **SOP-400 §4.6**. [`icm/check-before-contract-review.txt`](icm/check-before-contract-review.txt) |
| 3 | Review `40-cancel-check` | **Substantive.** Its scope `§3, §4.1-4.4, §5.1-5.4` would **never have loaded §4.6**. Added §4.6, plus a note to trust `get_eligibility`'s tier-aware answer |
| 4 | Review `41`, `00`, `10`, `20` | Version bump only. The sections they load were updated in place and need no new instructions |
| 5 | The new warning also found **older gaps** | SOP-410 §4.6 (read-back rule) wasn't loaded by `51`/`61` → added. SOP-010 §3.2, §3.4, §4.1 → documented exclusions in `tools/coverage.json` |
| 6 | `check` | ✅ **0 problems, 0 unloaded rules** ([`icm/check-after.txt`](icm/check-after.txt)) |
| 7 | Smoke test | Caught the contract change (it asserts the loaded scope) → updated to also assert §4.6 is loaded |

Diff: [`icm/diff-contracts.patch`](icm/diff-contracts.patch)

## 4. Upgrading the LangGraph RAG agent

| # | Step | What happened |
|---|---|---|
| 1 | Same Word SOPs, same API | No compile step |
| 2a | **Naive re-ingest:** `python -m rag.ingest --mode append` | Both versions indexed: SOP-400 v5.0 + v5.1, GUIDE-500 v1.7 + v1.8. **Stale exposure: 7 of 18 retrieval queries** pulled old text, e.g. v5.0's "PACKED: No". [`rag/ingest-append.txt`](rag/ingest-append.txt), [`rag/retrieval-eval-after-append-bm25.md`](rag/retrieval-eval-after-append-bm25.md) |
| 2b | **Correct re-ingest:** `--mode upsert` (delete by `doc_id`, then add) | Stale exposure **0/18** |
| 3 | Retrieval eval + 2 new cases (`gold-cancel-packed`, `packed-what-now`) | **The new rule wasn't retrieved.** "I'm a Gold member, can I still cancel…" missed SOP-400 §4.6 at k=4 ([k=4](rag/retrieval-eval-upsert-bm25-k4.md)) |
| 4 | **Tune retrieval: k 4 → 6** (global config) | §4.6 retrieved at rank 5. Overall recall@k 50% → 67% ([k=6](rag/retrieval-eval-final-bm25-k6.md), [k=8](rag/retrieval-eval-upsert-bm25-k8.md)). Costs ~+300 prompt tokens per model call, and **changes retrieval for every question**, so the full eval must be re-run |
| 5 | Agent prompts | No change. They hold no policy, by design |

All retrieval numbers here are **BM25 only** (no embeddings in the build environment). On a machine with Ollama, `python -m rag.ingest` adds `nomic-embed-text` vectors and hybrid retrieval. Re-run `python -m rag.eval_retrieval` to get those numbers.

## 5. Side by side

| | ICM | LangGraph RAG |
|---|---|---|
| Knowledge change | Edit SOP → recompile | Edit SOP → re-ingest |
| **Automatic list of what's affected** | ✅ `check`: 5 stages by name, plus the unloaded rule §4.6 | ❌ None. The retrieval eval shows problems only for queries someone wrote a case for |
| Stale-version risk | None: sources are regenerated, and drift is checked | **Real:** 7/18 queries with a naive append. Avoided only by the upsert discipline |
| New rule reaching the model | Guaranteed once a stage's scope includes it (`check` warns if none does) | Probabilistic: depends on k, chunking and wording (missed at k=4) |
| Files touched (beyond shared) | 7 contracts (1 substantive, 4 version-only, 2 latent fixes) + `coverage.json` + smoke test | 1 config value (`RAG_TOP_K`) + 2 retrieval cases + an ingest run |
| Blast radius | Local: the stages named by `check` | **Global:** k=6 changes every query's context |
| Effort to apply | Higher: review of 5 contracts | **Lower:** re-ingest and tune |
| Effort to *prove* it's right | Low: `check` = 0 + trace shows §4.6 loaded | Higher: retrieval eval + full answer eval, and only for queries you thought of |

**The trade-off the benchmark predicted showed up in practice: RAG is cheaper to change, ICM is cheaper to verify.**

## 6. Live-model results (run on the RTX 4070 Ti)

```powershell
python -m services.run_services --reseed          # window 1
python -m rag.ingest; python -m rag.server        # window 2 (embeddings + hybrid retrieval)
cd agent
npm.cmd run eval -- --system icm --runs 3
npm.cmd run eval -- --system rag --runs 3
cd ..; python tools/compare_bench.py              # side-by-side table
python -m rag.eval_retrieval                      # hybrid retrieval numbers
```

| Metric | ICM | RAG |
|---|---|---|
| Cases passing every run (13 × 3) | *pending* | *pending* |
| `cr0006-gold-cancel-packed` | *pending* | *pending* |
| `regression-cancel-packed` (Standard, must refuse) | *pending* | *pending* |
| p50 latency per turn | *pending* | *pending* |
| Input tokens per turn | *pending* | *pending* |
| Retrieval recall@6, hybrid | n/a | *pending* |
