# Stage 90-wrapup: Close the conversation and write the contact summary

## Mode
multi-turn

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L4 | runs/{run}/ | stage outputs | everything that happened in this conversation |

## Allowed tools
(none)

## Allowed actions
(none)

## Process
1. Thank the customer in one sentence and briefly recap anything that changed.
2. `complete_stage` with the summary below and `next_stage` = `00-intake`, in case they come back with something else.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/90-wrapup/ | `{ "disposition": "resolved"\|"referred"\|"abandoned", "summary": string (2 to 4 sentences, for the CRM), "changes": [string], "referrals": [string] }` |

## Next
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
