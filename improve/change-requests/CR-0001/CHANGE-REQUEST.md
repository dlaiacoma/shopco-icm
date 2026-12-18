# CR-0001: "Active orders" leaves out orders that are on their way

| | |
|---|---|
| **Status** | ✅ Approved and shipped (knowledge increment GUIDE-500 v1.7, SOP-200 v3.5; Order Status API v1.1.0) |
| **Raised** | 2026-12-17, from a customer 👎 plus the `omitted_open_orders` detector |
| **Owner of the fix** | Customer Care Operations (SOP owner), with Order Status API team for the API change |
| **Pipelines affected** | `00-intake`, `10-order-status` |
| **Model where observed** | qwen2.5:14b (local, Ollama) |

## 1. What happened

A customer (test account **C-1002 James**) asked about an order that was out for delivery, then asked what active orders he had. The assistant listed only the order that had just been placed and left out the one on the delivery truck, which they had discussed two messages earlier.

> **Customer:** what status is this order in? SO-240155
> **Assistant:** Your order SO-240155 is currently out for delivery. …
> **Customer:** what active orders do I have?
> **Assistant:** You have one active order: SO-240301, Status: Placed … ❌

Evidence: [`evidence/replayed-run/transcript.md`](evidence/replayed-run/transcript.md), [`trace.jsonl`](evidence/replayed-run/trace.jsonl), [`feedback.jsonl`](evidence/replayed-run/feedback.jsonl), [`triage-report.md`](evidence/triage-report.md).
The run folder is a deterministic replay of the observed conversation (`agent/test/repro-cr0001.ts`). It lets anyone reproduce the detection without a GPU.

## 2. How it was detected

| Signal | Source |
|---|---|
| 👎 *"It left out SO-240155, which is out for delivery right now"* | `feedback.jsonl` (thumbs-down button in the chat) |
| `omitted_open_orders`: *list_orders was filtered with {"status": "PLACED"}, so other open orders were never retrieved* | `tools/triage.py`, deterministic, runs on every conversation |

## 3. Diagnosis

From `trace.jsonl`, turn 3, stage `10-order-status`:

| Question | Finding |
|---|---|
| What did the model call? | `list_orders({"status": "PLACED"})`. It filtered to one status, so the out-for-delivery order was **never retrieved** |
| What knowledge was loaded? | SOP-200 §3–§4, GUIDE-500 §3–§4, voice.md (~680 tokens of L3) |
| Did any loaded text define "active" or "open" order? | **No.** The nearest thing was GUIDE-500 §3's "Customer can still" column, where only PLACED/PROCESSING list actions. "Active = changeable" is a reasonable but wrong reading |
| Did the API steer it wrong? | **Partly.** `list_orders` only had a single-value `status` filter with no description, so the easiest way to express "active" was one status |
| Model limitation? | Not primarily. The rule the model needed didn't exist anywhere it could read |

**Root cause buckets:** **knowledge gap** (primary) + **tool gap** (contributing).

## 4. Change (as approved)

| Layer | Change | File(s) |
|---|---|---|
| Knowledge (SOP owner) | **GUIDE-500 v1.6 → v1.7**: new §2.1 defines *open order* (anything not DELIVERED or CANCELLED, with customer synonyms); §2.2 defines *closed order* | `sops/GUIDE-500 … .docx` → `icm/sources/GUIDE-500.md` |
| Knowledge (SOP owner) | **SOP-200 v3.4 → v3.5**: new rule §3.6 (list *every* open order, don't limit to changeable ones, don't use a single-status filter); §4.1 names the open-orders lookup | `sops/SOP-200 … .docx` → `icm/sources/SOP-200.md` |
| API (API team) | **Order Status Service v1.1.0**: `GET /customers/{cid}/orders?open=true`, plus parameter descriptions steering away from `status` for this question | `services/order_status_service.py` → `icm/shared/api/tools.json` |
| ICM contracts (maintainer) | `10-order-status` now loads GUIDE-500 §2 and has an explicit step for open orders; `00-intake` routes open-orders questions to `10-order-status`; both cite the new versions | `icm/stages/00-intake/CONTEXT.md`, `icm/stages/10-order-status/CONTEXT.md`, `icm/CONTEXT.md` |

Diffs: [`diff-knowledge.patch`](diff-knowledge.patch), [`diff-contracts.patch`](diff-contracts.patch).

## 5. Verification

| Check | Result |
|---|---|
| `sop_to_icm.py check` right after the SOP version bump | ❌ 3 problems: **DRIFT** on `00-intake` (SOP-200 v3.4) and `10-order-status` (SOP-200 v3.4, GUIDE-500 v1.6). See [`check-before-contract-update.txt`](check-before-contract-update.txt). This forced the contract review |
| `check` after the contract update | ✅ 0 problems ([`check-after.txt`](check-after.txt), [`trace-report-after.md`](trace-report-after.md)) |
| API: `GET /customers/C-1002/orders?open=true` | ✅ `SO-240301 PLACED`, `SO-240155 OUT_FOR_DELIVERY` (cancelled SO-239990 excluded) |
| Stage `10-order-status` context now contains GUIDE-500 §2.1, SOP-200 §3.6, the `open: true` step | ✅ (L3 grows from ~680 to ~920 tokens) |
| Golden eval, replay of the observed behavior | ❌ as expected: `list_orders called with status="PLACED"`, `final reply missing "SO-240155"` |
| Golden eval on the live model after the change | **3/5** ([results](../../evals/results/2026-12-18-03-33-qwen2.5_14b.md)). The `open=true` fix worked, but intake answered instead of routing → **[CR-0002](../CR-0002/CHANGE-REQUEST.md)**, **[CR-0003](../CR-0003/CHANGE-REQUEST.md)** |
| Smoke test (cancel pipeline, unrelated) | ✅ still passes |

New regression tests added from this incident (they run on every future change):
`cr0001-james-active-orders`, `cr0001-maria-open-orders`, `cr0001-priya-not-arrived`, plus two unrelated regressions (`regression-tracking-shoes`, `regression-cancel-packed`).

## 6. Not in scope / follow-ups

- **Raw Markdown in replies** (`**out for delivery**`): the chat shows asterisks because CLAUDE.md asks for plain text but Qwen writes Markdown anyway. This is a separate issue, candidate **CR-0002** (render Markdown in the chat, or strip it).
- **Turn 1 greeting**: the model greeted James and *then* asked what SO-240155 was about, instead of looking it up. That's a minor intake behavior, worth watching in triage before changing anything.
