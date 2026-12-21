# CR-0004: Intake chats instead of routing, and "where is my …" goes to the wrong pipeline

| | |
|---|---|
| **Status** | ✅ Approved and shipped (runtime + contracts + routing table) |
| **Raised** | 2026-12-18, from the **round-2 live eval** (qwen2.5:14b, 5/9) |
| **Owner** | ICM maintainer (runtime + contracts) |
| **Pipelines affected** | `00-intake`, routing table (L1), `20-tracking` |

## 1. What happened

CR-0002 took intake's tools away, and intake stopped *answering*. It still *chatted*, asking questions it didn't need to:

```
USER   00-intake  SO-240155
REPLY  00-intake  "Hello James, it looks like you have an order number. Could you tell me what you'd like to know…"   ← never routed

USER   00-intake  Where are my running shoes?
REPLY  00-intake  "Could you please provide me with the order number for your running shoes order?"               ← never routed
```

When it did route, "Where's my daypack?" went to `10-order-status`. The eval (and a store associate) expected **tracking**:

```
COMPLETE  00-intake → 10-order-status   {"order_hint": "daypack"}
```

Evidence: [`evidence/live-eval-round2-qwen2.5-14b/`](evidence/live-eval-round2-qwen2.5-14b/) (all 9 run traces), [`evidence/triage-report.md`](evidence/triage-report.md), results [`03-46`](../../evals/results/2026-12-18-03-46-qwen2.5_14b.md).

## 2. Diagnosis

| Failure | Root cause | Bucket |
|---|---|---|
| Intake chats on a bare order number or a product question | A router stage could still reply in **free text**. Removing tools stopped it answering, but not talking | Contract gap: the capability was still there |
| "Where's my daypack?" → status | L1 mapped "where is my **order**" to status and "where is my **package**" to tracking. A product name fits both | Routing gap |

Same lesson as CR-0002, one level deeper: **the stage could still do something its job doesn't need.**

## 3. Change

| Layer | Change |
|---|---|
| Contracts | New `## Mode` section on every stage: `router`, `single-turn` or `multi-turn`. `00-intake` is `router` |
| Runtime: router mode | A fresh customer message in a router stage **must** end in a tool call: `complete_stage` (route) or the new `ask_customer(reason, text)`. A plain-text reply is held back from the customer, logged as `router_violation`, and the model is corrected once. With Claude, `tool_choice: any` is also sent |
| Runtime: deterministic backstop | `ask_customer` is **rejected** (`ask_rejected`) when the customer's message has an order number or order words (where, track, status, cancel, delivery, address…), unless the reason is `out_of_scope` |
| Routing table (L1) + intake | **"Where is my order / package / <product>" → `20-tracking`**, which reports status when nothing has shipped. "What's the status" and open orders stay with `10-order-status` |
| Compiler | Every stage must declare a `Mode`. `router` stages may not have data tools |
| Triage | `answered_in_intake` also fires when intake chats about an order without tools. `guard_corrected` counts how often the runtime had to step in |

Diffs: [`diff-contracts.patch`](diff-contracts.patch) · runtime: [`../CR-0005/diff-runtime.patch`](../CR-0005/diff-runtime.patch)

## 4. Verification

| Check | Result |
|---|---|
| `npm run test:guards` scenario 1: the exact live behavior ("Could you please provide the order number…") | ✅ held back → corrected → `ask_customer` rejected → routed to `20-tracking` with `order_hint: "running shoes"` → found SO-240190 |
| `test:guards` scenario 2: "hi" | ✅ `ask_customer(no_request)` accepted, stays in intake |
| A pipeline returning to intake mid-turn ("Anything else?") | ✅ not treated as a violation (found by the smoke test during this CR) |
| `check` | ✅ 0 problems |
| Triage on the round-2 live runs | `answered_in_intake` × 3 (previously missed) |
| New golden cases | `cr0004-greeting-stays-in-intake`, `cr0004-out-of-scope` (`cr0003-track-by-product` covers the routing fix) |
| **Live model** | Run `npm run eval` and commit the results file |

## 5. Trade-offs

- **One extra model call** when the router is corrected (only when it misbehaves). `guard_corrected` in triage shows how often that happens.
- The backstop regex is deliberately broad. A greeting that mentions "order" ("hi, quick question about an order") is routed rather than greeted. That's the safer failure.
