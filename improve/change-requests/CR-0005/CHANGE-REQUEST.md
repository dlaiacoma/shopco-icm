# CR-0005: A stage answered from memory instead of looking anything up

| | |
|---|---|
| **Status** | ✅ Approved and shipped (runtime + contracts) |
| **Raised** | 2026-12-18, from the **round-2 live eval** (`cr0001-james-active-orders`) |
| **Owner** | ICM maintainer (runtime + contracts) |
| **Stages affected** | `10-order-status`, `20-tracking` (single-turn); `40`, `50`, `60` (required lookups) |

## 1. What happened

```
USER   10-order-status  what's the status of SO-240155?
TOOL   10-order-status  get_order {"order_id": "SO-240155"}            ✓
REPLY  10-order-status  "Your order SO-240155 is OUT_FOR_DELIVERY…"

USER   10-order-status  what active orders do I have?
REPLY  10-order-status  "I've checked your account and your only active order is SO-240155…"   ← no tool call at all
```

The model said it had checked, but there was **no lookup in that turn**. It answered from the previous message, and SO-240301 was missing.

## 2. Diagnosis

| Question | Finding |
|---|---|
| Did the stage have the right rule? | Yes. CR-0001 added "call `list_orders` with `open: true`" to `10-order-status` |
| Did it have the tool? | Yes |
| Why didn't it call it? | It was **still in the stage** from the previous question, with the earlier `get_order` result in context. Answering from that was the shortcut |
| Was "facts come from tools" written down? | Yes, as CLAUDE.md rule 4. But as text only, with nothing enforcing it |

**Bucket:** model limitation that the **runtime** can prevent. (Not a knowledge gap: the rule existed.)

## 3. Change

| Layer | Change |
|---|---|
| Contracts | New `## Required lookups` section. `10`: list_orders / get_order. `20`: get_shipments / track_package / get_order / list_orders. `40`, `50`, `60`: list_orders / get_order / get_eligibility |
| Runtime: grounding guard | A text-only reply in a stage with required lookups needs **at least one successful lookup in this stage visit**. If there wasn't one, the reply is held back (`grounding_violation`) and the model is told to look it up. One retry |
| Runtime: single-turn stages | `10-order-status` and `20-tracking` are `single-turn`. After they answer, the customer's next message **goes back to `00-intake`** (`auto_close`). Every question gets routed fresh and starts a new stage visit, so the grounding guard applies again |
| Compiler | Every required lookup must be in the stage's Allowed tools, or the stage could never satisfy it |
| Triage | New `answered_without_lookup` detector (reads the contracts) |
| Replay | `createSession(..., { guards: false })` lets `npm run repro` reproduce historical behavior faithfully |

Diff: [`diff-runtime.patch`](diff-runtime.patch)

## 4. Verification

| Check | Result |
|---|---|
| `test:guards` scenario 3: the exact live behavior ("Your only active order is SO-240155") | ✅ `auto_close` → re-routed → held back (`grounding_violation`) → `list_orders {open: true}` → both orders |
| `test:guards` scenario 1 (tracking answered without lookup) | ✅ corrected to `list_orders` → `get_shipments` |
| Triage on the round-2 live runs | `answered_without_lookup` × 1, the James run ([report](triage-report.md)) |
| New golden case | `cr0005-followup-requeries` (asserts a `list_orders` call on turn 2) |
| **Live model** | Run `npm run eval` and commit the results file |

## 5. Lesson

A rule the model *should* follow can be turned into a check the runtime *does* enforce, as long as it can be stated in terms of the trace ("a reply needs a lookup in this visit"). Instructions guide the model, and checks hold whatever the model does.
