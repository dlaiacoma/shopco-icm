# CR-0003: The assistant can't find an order when the customer names a product

| | |
|---|---|
| **Status** | ✅ Approved and shipped (SOP-200 v3.6, Order Status API v1.2.0, contracts) |
| **Raised** | 2026-12-18, from the live eval run (`regression-tracking-shoes` failed) |
| **Owners of the fix** | Order Status API team (API), Customer Care Operations (SOP-200), ICM maintainer (contracts) |
| **Pipelines affected** | Every pipeline that starts by identifying an order: `10`, `20`, `40`, `50`, `60` |

## 1. What happened

> **Customer (C-1001 Maria):** Where are my running shoes?
> **Assistant:** I need a bit more information to help you. Could you please provide the order number or the date you placed the order? ❌

Maria has exactly one order with running shoes (SO-240190, shipped). A store associate would just find it.

Evidence: `../CR-0002/evidence/live-eval-qwen2.5-14b/2026-12-18-C-1001-1ccf7b/` (same live eval run).

## 2. How it was detected

Only by the golden eval (`regression-tracking-shoes`). **No triage detector fired**, because the reply was polite and well-formed. This is why evals and detectors complement each other: detectors catch patterns in every conversation, and evals catch specific expectations.

## 3. Diagnosis

| Question | Finding |
|---|---|
| Could the model have found the order? | **No, not efficiently.** `list_orders` returned id, date, total, status and item count, but **no item names**. Matching "running shoes" would have taken a `get_order` call for every order |
| Did any SOP say to identify orders by product? | **No.** SOP-200 §4.1 said: by order number, or from the order list |
| Also | It stayed in intake (CR-0002) |

**Root cause buckets:** **tool gap** (primary) + **knowledge gap** (the procedure didn't cover it).

## 4. Change

| Layer | Change | File(s) |
|---|---|---|
| API | **Order Status Service v1.2.0**: each order in `GET /customers/{cid}/orders` now includes `items` (names) | `services/order_status_service.py` → `icm/shared/api/tools.json` |
| Knowledge | **SOP-200 v3.5 → v3.6**: §4.1 rewritten as (a) by order number, (b) **by product**: match the customer's words to item names, use the order if exactly one matches and say which one, prefer open orders if several, (c) otherwise list and ask | `tools/sop_content.js` → `sops/*.docx` → `icm/sources/SOP-200.md` |
| Contracts | Entry stages `10`, `20`, `40`, `50`, `60` load SOP-200 §3.3 + §4.1 and resolve the order from intake's `order_hint` | `icm/stages/*/CONTEXT.md` |
| Compiler | **New check:** a stage that *loads* an SOP must also *cite* it, or a version bump can't flag it | `tools/sop_to_icm.py` |

Diffs: [`diff-knowledge.patch`](diff-knowledge.patch) · contracts: [`../CR-0002/diff-contracts.patch`](../CR-0002/diff-contracts.patch)

## 5. Verification

| Check | Result |
|---|---|
| `check` right after the SOP-200 bump, with the stricter compiler ([`check-before-contract-update.txt`](check-before-contract-update.txt)) | ❌ 5 problems: DRIFT on `00-intake` and `10-order-status`, and **3 stages loading SOPs they didn't cite** |
| Of those, **2 were latent since CR-0001**: `00-intake` and `20-tracking` loaded GUIDE-500 without citing it, so the v1.7 bump never flagged them | Fixed: citations added |
| `check` after ([`check-after.txt`](check-after.txt)) | ✅ 0 problems |
| `GET /customers/C-1004/orders` | ✅ `SO-240120 SHIPPED ["Summit 22L Daypack, Slate"]` |
| Scripted flow "Where's my daypack?" | ✅ intake → `20-tracking` (`order_hint: "daypack"`) → `list_orders` returns item names → SO-240120 |
| New golden cases | `cr0003-track-by-product` (Tom, daypack), `cr0003-cancel-by-product` (Maria, rain jacket). `regression-tracking-shoes` now also asserts `20-tracking` |
| **Live model after the change** | **5/9** ([results](../../evals/results/2026-12-18-03-46-qwen2.5_14b.md)). Every pass now goes through the right stage. Remaining failures → [CR-0004](../CR-0004/CHANGE-REQUEST.md), [CR-0005](../CR-0005/CHANGE-REQUEST.md) |

## 6. Lesson

The compiler's drift check had a blind spot: it trusted the Traceability table and never compared it with what the stage actually loads. Improving the improvement tooling is part of the loop too.
