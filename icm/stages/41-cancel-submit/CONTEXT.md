# Stage 41-cancel-submit: Propose the cancellation, then confirm it

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-400.md | §4.3, §4.5, §5.4-5.6 | read-back, finality, refund timing |
| L3 | shared/api/order-mgmt.md | cancel_order | action parameters |
| L4 | runs/{run}/40-cancel-check/output.json | all | order, reason, items, total |

## Allowed tools
- get_order

## Allowed actions
- cancel_order

## Process
1. Read back the order number, items and total, and say that cancelling can't be undone (§4.3, §5.4). In the same message, call `propose_action` with `cancel_order` (`order_id`, `reason`).
2. Wait for the action result.
   - Confirmed and succeeded: verify with `get_order` (status CANCELLED), confirm it, and explain refund timing (§4.5).
   - Declined: acknowledge that the order stays as it is.
   - Failed (for example the order was packed in the meantime): explain and offer the alternative from SOP-400 §3.
3. `complete_stage` to `00-intake`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/41-cancel-submit/ | `{ "order_id", "outcome": "cancelled"\|"declined"\|"failed", "detail" }` |

## Next
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-400 | 5.1 | 5.4-5.6, 4.3, 4.5 |
