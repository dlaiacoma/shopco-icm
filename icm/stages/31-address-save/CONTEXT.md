# Stage 31-address-save: Propose saving the address, then confirm it

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-100.md | §4.5, §5.6-5.7 | save step and follow-up about open orders |
| L3 | shared/api/address.md | add_saved_address, update_saved_address | action parameters |
| L4 | runs/{run}/30-address-capture/output.json | all | the validated address to save |

## Allowed tools
- list_saved_addresses
- list_orders

## Allowed actions
- add_saved_address
- update_saved_address

## Process
1. Call `propose_action` with `add_saved_address` (mode add) or `update_saved_address` (mode update, with `address_id`). Use the standardized fields from the L4 output exactly as they are, plus `label` and `make_default`. In the same message, tell the customer to review and confirm the card.
2. Wait for the action result.
   - Confirmed and succeeded: verify with `list_saved_addresses`, then confirm it back to the customer (§5.7).
   - Declined: acknowledge it, don't push, and return to intake.
   - Failed: explain the error plainly and offer to try again (back to `30-address-capture`).
3. SOP-100 §4.5: `list_orders` and, if any are PLACED or PROCESSING, ask whether those should ship to the new address too.
4. `complete_stage`. If they want open orders re-addressed, go to `50-shipto-capture`. Otherwise go to `00-intake`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/31-address-save/ | `{ "outcome": "saved"\|"declined"\|"failed", "address_id": int\|null, "open_orders_offered": [order_id] }` |

## Next
- `00-intake`
- `50-shipto-capture`
- `30-address-capture`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-100 | 4.2 | 5.6-5.7, 4.5 |
