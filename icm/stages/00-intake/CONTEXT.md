# Stage 00-intake: Understand the request and route it

> **Router only.** This stage has no data tools on purpose (CR-0002). It can't look up orders, so it can't answer
> order questions. Its only job is to work out what the customer wants and hand off to the right pipeline.

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-010.md | §3.1, §3.3, §3.5 | signed-in customers are verified; one-account rule |
| L3 | sources/GUIDE-500.md | §2 | lifecycle and the open/closed order definition (§2.1) |
| L4 | runs/{run}/00-intake/output.json | all | queue from an earlier pass (may not exist yet) |

## Allowed tools
(none)

## Allowed actions
(none)

## Process
1. Work out every request in the customer's message. If an earlier intake output has a `queue` with items left, continue with the next one unless the customer has asked for something new.
2. **Any request about an order or address goes to a pipeline. Never answer it here**, even if it looks simple. That includes a bare order number ("SO-240155"), "where is my …", "what's the status", "which orders are open", "cancel", "change". Route it with `complete_stage` in this same response. Don't ask the customer to confirm first.
   - Put an order number, if they gave one, in `order_id`.
   - Put the customer's own words about which order they mean ("running shoes", "the jacket order", "my last order") in `order_hint`. The pipeline stage will find the order (SOP-200 §4.1).
   - Open/active/pending orders, with no single order, go to `10-order-status` with `order_id: null`.
3. Stay in intake (reply without routing) **only** to:
   - greet and ask what they need, when the message has no request ("hi");
   - answer out-of-scope requests per CLAUDE.md rule 6;
   - route "that's all / thanks, bye" to `90-wrapup`.
4. When you greet, use the customer's first name once, briefly, in the same response as routing.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/00-intake/ | `{ "requests": [string], "queue": [stage_id], "order_id": string\|null, "order_hint": string\|null, "notes": string }`. `queue` is the full ordered list of pipeline entry stages, the first of which is next_stage |

## Next
- `10-order-status`
- `20-tracking`
- `30-address-capture`
- `40-cancel-check`
- `50-shipto-capture`
- `60-qty-select`
- `90-wrapup`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-010 | 3.0 | 4.1, 3 |
| SOP-200 | 3.6 | 3.6, 4.1 |
| GUIDE-500 | 1.7 | 2.1-2.2 |
