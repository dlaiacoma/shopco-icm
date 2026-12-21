# Stage 40-cancel-check: Check that the order can be cancelled and get the reason

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-400.md | §3, §4.1-4.4, §4.6, §5.1-5.4 | eligibility (incl. Gold members, §4.6), rules, procedure |
| L3 | sources/SOP-200.md | §3.3, §4.1 | identifying the order by number or by product |
| L4 | runs/{run}/00-intake/output.json | all | which order |

## Allowed tools
- list_orders
- get_order
- get_eligibility
- list_cancel_reasons

## Required lookups
At least one must succeed in this stage visit before any text-only reply. The runtime enforces this (CR-0005). Never answer from memory or earlier messages.
- list_orders
- get_order
- get_eligibility

## Allowed actions
(none)

## Process
1. Identify the order per SOP-200 §4.1: use `order_id` from intake's output; if it's null, call `list_orders` and match intake's `order_hint` (the customer's words, e.g. "running shoes") against each order's `items`. If exactly one matches, use it and tell the customer which order you found.
2. `get_eligibility` (SOP-400 §4.1). Don't rely on an earlier status.
3. Not cancellable: explain why using the SOP-400 §3 table, offer the alternative from the table, and return to `00-intake`. Eligibility depends on the customer's tier (SOP-400 §4.6) and `get_eligibility` already applies it, so trust its `can_cancel`, not the status alone. For a non-Gold customer with a PACKED order, don't mention the Gold exception unless they ask.
4. Cancellable: ask why they're cancelling, in natural words, then map the answer to a reason code from `list_cancel_reasons` (§4.2). Don't show codes to the customer.
5. If the reason suggests a change would solve it (wrong size, quantity, address), offer that first (§4.4). If they take it, route there.
6. `get_order` for the read-back data. `complete_stage` to `41-cancel-submit`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/40-cancel-check/ | `{ "order_id", "eligible": bool, "reason": reason_code\|null, "reason_text", "items": [string], "total": number }` |

## Next
- `41-cancel-submit`
- `50-shipto-capture`
- `60-qty-select`
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-400 | 5.1 | 5.1-5.3, 3, 4.1-4.4, 4.6 |
| SOP-200 | 3.6 | 4.1 |
