# Stage 50-shipto-capture: Check eligibility and capture a valid new ship-to address

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-410.md | §3, §4.1-4.3, §5.1-5.4 | eligibility, rules, capture steps |
| L3 | sources/SOP-110.md | §3, §4, §5 | validation outcomes |
| L3 | sources/SOP-200.md | §3.3, §4.1 | identifying the order by number or by product |
| L3 | shared/api/address.md | validate_address | validation response |
| L4 | runs/{run}/00-intake/output.json | all | which order |
| L4 | runs/{run}/30-address-capture/output.json | address | a just-saved new address, if the customer came from 31-address-save |

## Allowed tools
- list_orders
- get_order
- get_eligibility
- list_saved_addresses
- validate_address

## Required lookups
At least one must succeed in this stage visit before any text-only reply. The runtime enforces this (CR-0005). Never answer from memory or earlier messages.
- list_orders
- get_order
- get_eligibility

## Allowed actions
(none)

## Process
1. Identify the order per SOP-200 §4.1: use `order_id` from intake's output; if it's null, call `list_orders` and match intake's `order_hint` (the customer's words, e.g. "running shoes") against each order's `items`. If exactly one matches, use it and tell the customer which order you found. Then `get_eligibility` (SOP-410 §4.1). If the ship-to can't be changed, explain why (SOP-410 §3), mention that shipped orders can't be redirected (SOP-300 §3.6), and return to `00-intake`.
2. Ask where it should go. A saved address (`list_saved_addresses`) or the address just captured in stage 30 can be used.
3. Validate it, even if it's saved (§5.3). Handle results per SOP-110 §5. It must end up VALID.
4. Reject PO Boxes for orders (§4.2, SOP-110 §4.4) and ask for a street address.
5. `complete_stage` to `51-shipto-submit` with the standardized address.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/50-shipto-capture/ | `{ "order_id", "eligible": bool, "address": {line1,line2,city,state,zip}\|null, "from_saved_label": string\|null }` |

## Next
- `51-shipto-submit`
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-410 | 3.3 | 5.1-5.4, 3, 4.1-4.3 |
| SOP-110 | 2.1 | 5.1-5.5 |
| SOP-200 | 3.6 | 4.1 |
