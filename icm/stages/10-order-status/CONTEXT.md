# Stage 10-order-status: Tell the customer where their order stands

## Mode
single-turn

Answers one question per visit. When the customer sends the next message, the runtime returns to `00-intake` so it's routed fresh (CR-0005).

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-200.md | §3, §4 | status inquiry rules and procedure (incl. §3.6 open orders) |
| L3 | sources/GUIDE-500.md | §2, §3, §4 | open vs closed orders, customer phrasing, durations, shipping methods |
| L3 | _config/voice.md | all | wording |
| L4 | runs/{run}/00-intake/output.json | all | which order |

## Allowed tools
- list_orders
- get_order
- get_order_history

## Required lookups
At least one must succeed in this stage visit before any text-only reply. The runtime enforces this (CR-0005). Never answer from memory or earlier messages.
- list_orders
- get_order

## Allowed actions
(none)

## Process
1. Identify the order per SOP-200 §4.1: use `order_id` from intake's output; if it's null, call `list_orders` and match intake's `order_hint` (the customer's words, e.g. "running shoes") against each order's `items`. If exactly one matches, use it and tell the customer which order you found. Then `get_order`. If nothing matches, list up to 4 recent orders and ask (SOP-200 §3.3).
   - **Open / active / pending / "on the way" orders** (SOP-200 §3.6, GUIDE-500 §2.1): call `list_orders` with `open: true`, never with `status`. List every order it returns, newest first, each with its status in customer language. Out-for-delivery, shipped and packed orders are open too.
2. Explain the status in customer language (GUIDE-500 §3), when it last changed, and what happens next. Mention the items briefly ("your rain jacket and sun hat").
3. Use `get_order_history` only if the customer asks when something happened.
4. Offer the next step: tracking if shipped (SOP-200 §3.4), or the option to change/cancel if PLACED or PROCESSING (SOP-200 §3.5).
5. Each visit answers one question from fresh lookups. When it's answered, `complete_stage`. If the customer takes up an offer, route to that pipeline. Otherwise return to `00-intake`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/10-order-status/ | `{ "order_id": string\|null, "order_ids": [string] (when listing several), "status", "told_customer": string }` |

## Next
- `00-intake`
- `20-tracking`
- `40-cancel-check`
- `50-shipto-capture`
- `60-qty-select`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-200 | 3.6 | 4.1-4.5, 3 |
| GUIDE-500 | 1.8 | 2.1-2.2, 3, 4 |
