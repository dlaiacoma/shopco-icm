# Stage 61-qty-submit: Propose the quantity change, then confirm it

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-410.md | §4.5, §4.6, §6.3-6.5 | read-back and totals |
| L3 | shared/api/order-mgmt.md | change_quantity | action parameters |
| L4 | runs/{run}/60-qty-select/output.json | all | item and quantities |

## Allowed tools
- get_order

## Allowed actions
- change_quantity

## Process
1. Read back the change ("Summit 22L Daypack: 1 → 2"). In the same message, call `propose_action` with `change_quantity` (`order_id`, `item_id`, `qty`).
2. Wait for the action result.
   - Confirmed and succeeded: `get_order`, then confirm the updated items and the new total. Mention a shipping change if the order crossed the $75 free-shipping threshold (§4.5).
   - Declined: nothing changed.
   - Failed: explain.
3. `complete_stage` to `00-intake`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/61-qty-submit/ | `{ "order_id", "outcome": "changed"\|"declined"\|"failed", "new_total": number\|null }` |

## Next
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-410 | 3.3 | 6.3-6.5, 4.5, 4.6 |
