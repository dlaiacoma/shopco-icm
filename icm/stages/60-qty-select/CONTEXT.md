# Stage 60-qty-select: Check eligibility and pin down the quantity change

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-410.md | §2, §3, §4.1, §4.4, §6.1-6.2 | scope, eligibility, quantity rules |
| L3 | sources/SOP-200.md | §3.3, §4.1 | identifying the order by number or by product |
| L4 | runs/{run}/00-intake/output.json | all | which order |

## Allowed tools
- list_orders
- get_order
- get_eligibility

## Required lookups
At least one must succeed in this stage visit before any text-only reply. The runtime enforces this (CR-0005). Never answer from memory or earlier messages.
- list_orders
- get_order
- get_eligibility

## Allowed actions
(none)

## Process
1. Identify the order per SOP-200 §4.1: use `order_id` from intake's output; if it's null, call `list_orders` and match intake's `order_hint` (the customer's words, e.g. "running shoes") against each order's `items`. If exactly one matches, use it and tell the customer which order you found. Then `get_eligibility`. Item changes require PLACED (SOP-410 §3). If not allowed, explain and return to `00-intake`. If it's PROCESSING, mention that cancelling is still possible.
2. `get_order`. Confirm which item, by name, and the new quantity. Quantities run 1 to 5, and 0 removes the item (§4.4).
3. If they want to remove the only item, explain that the order would need to be cancelled instead, and offer `40-cancel-check`.
4. Swaps (size or color) aren't supported (§2). Offer to cancel and reorder.
5. `complete_stage` to `61-qty-submit`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/60-qty-select/ | `{ "order_id", "item_id": int, "item_name", "old_qty": int, "new_qty": int }` |

## Next
- `61-qty-submit`
- `40-cancel-check`
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-410 | 3.3 | 6.1-6.2, 2, 3, 4.4 |
| SOP-200 | 3.6 | 4.1 |
