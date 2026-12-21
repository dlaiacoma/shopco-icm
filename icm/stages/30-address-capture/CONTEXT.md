# Stage 30-address-capture: Collect and validate a saved address

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-100.md | §2, §4, §5.1-5.5 | saved-address rules and capture steps |
| L3 | sources/SOP-110.md | §3, §4, §5 | how to handle each validation result |
| L3 | shared/api/address.md | validate_address | validation request/response |
| L3 | _config/voice.md | all | read-back wording |

## Allowed tools
- list_saved_addresses
- validate_address

## Allowed actions
(none)

## Process
1. `list_saved_addresses`. Work out whether the customer is changing an existing address (which label?) or adding a new one (SOP-100 §5.1).
2. Collect street, apt/suite, city, state and ZIP. Ask only for what's missing (§5.2).
3. `validate_address` and handle the result exactly per SOP-110 §5:
   - VALID: read back the standardized address.
   - CORRECTED: explain the correction and its reason, and ask the customer to confirm. If they agree, validate the candidate again. It must come back VALID.
   - NEEDS_UNIT: ask for the apartment, suite or unit number and validate again.
   - INVALID: say what failed and re-collect only that.
   If it fails twice for the same address, apply SOP-110 §4.3.
4. If it's a PO Box, mention that orders can't ship there (SOP-100 §4.4).
5. Ask for a label if it's a new address (default "Home"), and whether it should be the default (§5.5).
6. When you have a VALID standardized address and those answers, `complete_stage` to `31-address-save`.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/30-address-capture/ | `{ "mode": "add"\|"update", "address_id": int\|null, "label", "make_default": bool, "address": {line1,line2,city,state,zip} (standardized, VALID), "po_box": bool }` |

## Next
- `31-address-save`
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-100 | 4.2 | 5.1-5.5, 4 |
| SOP-110 | 2.1 | 5.1-5.5, 4 |
