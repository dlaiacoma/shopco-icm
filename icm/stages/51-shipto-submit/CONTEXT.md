# Stage 51-shipto-submit: Propose the ship-to change, then confirm it

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-410.md | §4.3, §4.5, §4.6, §5.5-5.7 | read-back, totals, follow-up offer |
| L3 | shared/api/order-mgmt.md | change_ship_to | action parameters |
| L4 | runs/{run}/50-shipto-capture/output.json | all | order and validated address |

## Allowed tools
- get_order

## Allowed actions
- change_ship_to

## Process
1. Read back the order number and the standardized address (§5.5). In the same message, call `propose_action` with `change_ship_to` (`order_id` plus the address fields exactly as standardized).
2. Wait for the action result.
   - Confirmed and succeeded: `get_order`, then confirm the new ship-to and the new total. Tax follows the destination state (§4.5).
   - Declined: the order keeps its current address.
   - Failed: explain (for example it was packed in the meantime, or the address was rejected) and return to intake.
3. If the address isn't one of their saved addresses, offer to save it (§4.3). If they want to, go to `30-address-capture`.
4. `complete_stage`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/51-shipto-submit/ | `{ "order_id", "outcome": "changed"\|"declined"\|"failed", "new_total": number\|null }` |

## Next
- `00-intake`
- `30-address-capture`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-410 | 3.3 | 5.5-5.7, 4.3, 4.5, 4.6 |
