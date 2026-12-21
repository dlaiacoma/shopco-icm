# CR-0002: Intake answers order questions itself instead of routing

| | |
|---|---|
| **Status** | ✅ Approved and shipped (contract change only, no SOP or API change) |
| **Raised** | 2026-12-18, from the **live** eval run of CR-0001 (qwen2.5:14b) plus the new `answered_in_intake` detector |
| **Owner of the fix** | ICM maintainer |
| **Pipelines affected** | `00-intake` (now router-only), entry stages `10`, `20`, `40`, `50`, `60` (now resolve the order themselves) |

## 1. What happened

After CR-0001 shipped, the golden evals were run against the live local model. Result: **3/5 passed**, and the traces show the passes were partly luck:

| Eval case | Result | Which stage answered? |
|---|---|---|
| `cr0001-james-active-orders` | ❌ fail | **00-intake**, all three turns |
| `cr0001-maria-open-orders` | ✅ pass | **00-intake** |
| `cr0001-priya-not-arrived` | ✅ pass | **00-intake**. The reply also said SO-240205 is "out for delivery" when it's SHIPPED with a weather exception ❗ |
| `regression-tracking-shoes` | ❌ fail | **00-intake** (asked for the order number) |
| `regression-cancel-packed` | ✅ pass | `40-cancel-check` ✔ (the only correct route) |

**4 of 5 conversations were answered by the stage whose job is to route.**

Evidence: [`evidence/live-eval-qwen2.5-14b/`](evidence/live-eval-qwen2.5-14b/) (the five real run folders), [`evidence/eval-results-before.md`](evidence/eval-results-before.md).

## 2. How it was detected

| Signal | Source |
|---|---|
| 2 failing golden cases | `npm run eval` → `improve/evals/results/2026-12-18-03-33-qwen2.5_14b.md` |
| `answered_in_intake` × 4 (new detector, added for this CR) | `tools/triage.py` → [`evidence/triage-report.md`](evidence/triage-report.md) |

The output-only assertions **passed** two cases that were handled by the wrong stage. That's why this CR also adds **process assertions** (`must_reach_stages`) to the eval format.

## 3. Diagnosis

From `trace.jsonl` of the James run:

```
USER   00-intake  what active orders do I have?
TOOL   00-intake  list_orders {"open": true}   → [SO-240301 PLACED, SO-240155 OUT_FOR_DELIVERY]   ← CR-0001's API fix worked
REPLY  00-intake  "You have one active order: SO-240301 …"                                      ← but intake answered
```

- `00-intake` was allowed `list_orders` so it could resolve vague references. That gave it **the data to answer**, but none of the **rules** for answering (SOP-200 §3.6 and GUIDE-500 §3 are loaded only in `10-order-status`).
- The contract said "route" in its text. A 14B model took the shortcut anyway, because the capability was there.
- Priya's wrong "out for delivery" fits the same pattern: an answer composed without the status reference or tracking data that the right stage would have loaded.

**Root cause bucket:** **contract gap (stage overreach)**. The stage had a capability its job didn't need.

## 4. Change

**Principle: when a model ignores an instruction, remove the capability rather than repeat the instruction more firmly.**

| File | Change |
|---|---|
| `icm/stages/00-intake/CONTEXT.md` | **Allowed tools: (none).** Router-only. Any order or address request is routed in the same response. The customer's description of the order goes in a new output field, `order_hint` |
| `icm/stages/{10,20,40,50,60}/CONTEXT.md` | Step 1 now resolves the order itself from `order_id` / `order_hint` per SOP-200 §4.1 (see CR-0003) |
| `icm/CONTEXT.md` (L1) | States that intake is router-only and passes `order_id` / `order_hint` |
| `tools/triage.py` | New detector `answered_in_intake`. `omitted_open_orders` no longer flags `open=true` or single-order questions (false positives found on this data) |
| `agent/test/eval.ts` | New assertion `must_reach_stages`. Existing cases now also assert the right stage answered |
| `agent/test/smoke.ts` | Asserts intake is offered only `complete_stage` |

Diff (CR-0002 and CR-0003 together): [`diff-contracts.patch`](diff-contracts.patch)

## 5. Verification

| Check | Result |
|---|---|
| Runtime: tools offered in `00-intake` | ✅ only `complete_stage` (asserted in the smoke test) |
| Scripted routing flow: "Where's my daypack?" → intake routes with `order_hint: "daypack"` → `20-tracking` finds SO-240120 by item name | ✅ |
| Smoke test, CR-0001 replay | ✅ / ❌ as designed |
| `sop_to_icm.py check` | ✅ 0 problems |
| New golden cases | `cr0002-bare-order-number`, `cr0002-status-routes`, plus `must_reach_stages` on all existing order cases |
| **Live model after the change** | **5/9** ([results](../../evals/results/2026-12-18-03-46-qwen2.5_14b.md)). Every pass now goes through the right stage. Remaining failures → [CR-0004](../CR-0004/CHANGE-REQUEST.md), [CR-0005](../CR-0005/CHANGE-REQUEST.md) |

## 6. Trade-off accepted

Intake can no longer say "I see three orders, which one?" by itself. That clarifying question now comes from the pipeline stage, which has the SOP sections to do it properly. It may cost one extra model step per conversation (~1-2 s locally).
