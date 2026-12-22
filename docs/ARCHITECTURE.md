# Architecture: how the ICM chatbot is built

> Diagrams comparing this build with a RAG chatbot are in [AGENTIC-VS-RAG.md](AGENTIC-VS-RAG.md). The improvement loop is in [SELF-IMPROVEMENT.md](../SELF-IMPROVEMENT.md).

## The pieces

```
 Browser (Vite dev server :5173)
   ├─ Legacy Care Console ──/svc/*──▶ address :8001 · order-status :8002 · tracking :8003 · order-mgmt :8004
   │                                   (FastAPI, shared SQLite file data/shop.db)
   └─ Assistant (ICM) ─────/agent/*─▶ ICM agent :8787 (Node/TypeScript)
                                         ├─ reads   icm/ workspace (L0–L4) for the current stage
                                         ├─ calls   read tools ──▶ services
                                         ├─ calls   the model (Claude or a local OpenAI-compatible model)
                                         └─ writes  only from the Confirm click ──▶ services
```

| Folder | What's in it |
|---|---|
| `services/` | `address_service.py`, `order_status_service.py`, `tracking_service.py`, `order_mgmt_service.py`, `address_validation.py` (mock USPS rules), `seed.py` (dummy data relative to today), `run_services.py` |
| `sops/` | 7 SOPs + 1 guide as `.docx`, generated from `tools/sop_content.js` |
| `ui/src/pages/` | Legacy screens, one per service |
| `ui/src/assistant/` | Chat screen + ICM inspector |
| `agent/src/` | `icm.ts` (workspace loader), `tools.ts` (manifest + HTTP executor + ownership checks), `runtime.ts` (stage loop), `llm.ts` (providers), `server.ts` (HTTP API) |
| `icm/` | The ICM workspace (below) |
| `tools/` | `sop_to_icm.py` (the compiler), `triage.py` (miss detector), `tool_map.json`, `coverage.json`, `build_sops.js` |
| `improve/` | `change-requests/CR-*/` (evidence, diffs, check output), `evals/cases/*.json` (golden conversations), `evals/results/` |

## The ICM workspace

```
icm/
  CLAUDE.md                   L0  identity + hard rules                         always loaded
  CONTEXT.md                  L1  intent → pipeline routing table               always loaded
  stages/NN-name/CONTEXT.md   L2  the stage contract                            current stage only
  sources/SOP-*.md            L3  GENERATED from sops/*.docx                    by section, e.g. "§4.1-4.4"
  shared/api/*.md             L3  GENERATED API excerpts                        by operation name
  shared/api/tools.json           GENERATED tool/action manifest (the agent builds its tools from this)
  _config/roles/*.json        L3  what a role may use (digital-assistant, csr-tier1 example)
  _config/voice.md            L3  wording rules
  runs/<session>/             L4  stage outputs, actions.jsonl, transcript.md, trace.jsonl, feedback.jsonl, session.json
  _build/trace-report.md          coverage / drift report from `check`
```

### Pipelines

| Intent | Stages | SOPs |
|---|---|---|
| Order status | `10-order-status` | SOP-200, GUIDE-500 |
| Tracking / delivery problems | `20-tracking` | SOP-300 |
| Saved address | `30-address-capture` → `31-address-save` | SOP-100, SOP-110 |
| Cancel | `40-cancel-check` → `41-cancel-submit` | SOP-400 |
| Change ship-to | `50-shipto-capture` → `51-shipto-submit` | SOP-410 §5, SOP-110 |
| Change quantity | `60-qty-select` → `61-qty-submit` | SOP-410 §6 |
| Wrap-up | `90-wrapup` | none |

Every conversation starts in `00-intake`, and pipelines return there when they finish. Intake is **router-only** (no data tools, CR-0002). It passes `order_id` and the customer's own description (`order_hint`) to the pipeline, which finds the order (SOP-200 §4.1).

### Anatomy of a stage contract

```markdown
# Stage 40-cancel-check: …
## Mode              router | single-turn | multi-turn                  ← how the runtime treats replies (CR-0004/0005)
## Inputs            | Layer | File/Location | Section/Scope | Why |   ← the loader reads exactly these
## Allowed tools     - get_eligibility …                                ← read tools this stage may call
## Required lookups  - get_eligibility …                                ← one must succeed before a text-only reply
## Allowed actions   - cancel_order (submit stages only)                ← what it may PROPOSE
## Process           numbered steps citing SOP sections
## Outputs           shape of output.json                               ← L4 for later stages
## Next              - `41-cancel-submit` …                             ← allowed exits (enforced)
## Traceability      | SOP-400 | 5.0 | 5.1-5.3, 3, 4.1-4.4 |           ← checked by the compiler
```

Scope syntax the loader understands: `all`, `§3` (a whole section), `§4.2`, `§5.1-5.4` (numbered lines), `tool_a, tool_b` (`###` blocks in API excerpts), and JSON keys for L4 files (`address`).

## One conversational turn

1. **Assemble context** for the current stage: L0 + L1 + a session block (customer, date, completed stages, pending action) + L2 + each Inputs row, cut to its scope. The inspector shows this list with token counts. Each stage comes to about 1.7–2.6k tokens.
2. **Build the tool list:** the stage's allowed tools ∩ the role's tools, plus `complete_stage` (limited to the stage's Next list) and `propose_action` (only if the stage has allowed actions).
3. **Call the model.** For each tool call:
   - read tool → ownership check (any `order_id` must belong to the signed-in customer) → HTTP call;
   - tool not allowed in this stage → refused and logged as `tool_denied`;
   - `complete_stage` → writes `runs/<session>/<stage>/output.json` and switches stage. The loop continues in the new stage within the same turn;
   - `propose_action` → params validated against the action's schema and ownership → a card is shown → the turn ends.
4. **Compaction:** when a stage ends, its tool traffic is removed from the history. Only the dialogue text and the stage's `output.json` carry forward. This is ICM's context isolation in practice.
5. **Confirm click** → `POST /agent/sessions/:id/actions/:aid/confirm` → the server executes the stored params (actor `chatbot:user-confirmed`) → the result goes back to the model as an `[EVENT]` → the stage verifies by reading back and finishes.

## Runtime guards (rounds 3+)

| Guard | Trigger | Response |
|---|---|---|
| Router mode | Fresh customer message in a `router` stage answered with plain text | Held back, `router_violation`, one corrective retry (+ `tool_choice: any` with Claude) |
| `ask_customer` backstop | Router tries to ask instead of route, on a message with an order number or order words | Rejected, `ask_rejected` |
| Finish early | `complete_stage` before the model has read its lookup results, or before a single-turn stage has answered the customer (CR-0009) | Rejected, `premature_finish`, and the output isn't saved |
| Loop stop | A single-turn stage is entered again after finishing in the same turn (CR-0009) | Turn ends, `loop_stopped` |
| No blank replies | A turn ends with no text and no confirmation card (CR-0009) | A fixed apology is sent, `no_reply` |
| Grounding | Text-only reply in a stage with `Required lookups` and none succeeded this visit | Held back, `grounding_violation`, one corrective retry |
| Single-turn | Next customer message after a `single-turn` stage answered | `auto_close` back to `00-intake` |

Each guard retries at most once per turn, then lets the reply through and logs it. Sessions can be created with `{ guards: false }` to replay historical behavior.

## Safety properties (independent of which model you use)

| Property | Where it's enforced |
|---|---|
| The model cannot write | Writes exist only as actions. The model can only call `propose_action`. Execution happens only in the Confirm route (`server.ts`) |
| Only the signed-in customer's data | `customer_id` is injected by the runtime, and `order_id` is ownership-checked (`tools.ts`) |
| Least privilege per stage | Allowed tools/actions per contract ∩ role file (`runtime.ts`) |
| Valid stage transitions only | `complete_stage.next_stage` is an enum of the contract's Next list |
| Business rules can't be bypassed | Services re-check status gates, VALID-only addresses and the PO Box ban for every caller |
| Audit trail | `runs/<session>/actions.jsonl`, `transcript.md`, and the order status history (`actor`) |

## The compiler: `tools/sop_to_icm.py`

| Command | Input | Output |
|---|---|---|
| `ingest` | `sops/*.docx` | `icm/sources/<ID>.md`, with frontmatter: doc id, version, source sha, "generated, don't edit" |
| `apis` | Each service's live OpenAPI (imported, no server needed) + `tools/tool_map.json` | `icm/shared/api/tools.json`, `icm/shared/api/<service>.md` |
| `check` | Stage contracts, sources, manifest, role, `tools/coverage.json` | `icm/_build/trace-report.md`; exit code 1 if there are problems |
| `all` | All three | |

`check` fails when:
- a stage cites an SOP version that doesn't match the ingested source (**DRIFT**);
- an SOP **Procedure** step isn't cited by any stage and isn't excluded with a reason in `coverage.json` (**NOT COVERED**);
- a stage **loads** an SOP it doesn't **cite** in Traceability (otherwise a version bump couldn't flag it), added in CR-0003;
- a stage allows a tool or action that doesn't exist, or that the role doesn't permit.

`tool_map.json` is where API operations become ICM capabilities: `tools` (read), `actions` (write, human-confirmed), `inject` (filled from the session, hidden from the model), `rename` (model-friendly param names), and `not_exposed` (deliberately withheld, with the reason).

## Extending it

### Example 1: an SOP changes

Say SOP-400 adds a rule that Gold members get an extra cancellation window.

1. Edit SOP-400 in `tools/sop_content.js`: add the rule and a new procedure step, and bump `version` to `5.1`.
2. Regenerate the Word files and recompile:
   ```powershell
   cd tools; npm.cmd install; node build_sops.js; cd ..
   python tools\sop_to_icm.py all
   ```
3. `check` reports **DRIFT** on `40-cancel-check` and `41-cancel-submit` (they cite v5.0), and **NOT COVERED** for the new step.
4. Update those contracts' Process, Inputs scope and Traceability (`| SOP-400 | 5.1 | … |`).
5. Run `check` again until it reports 0 problems, then restart the agent.

### Example 2: expose a new API operation

Say you want the assistant to set a default address.

1. Add it to `actions` in `tools/tool_map.json`:
   `{"name": "set_default_address", "service": "address", "op": "POST /customers/{cid}/addresses/{aid}/default", "inject": {"cid": "customer_id"}, "rename": {"aid": "address_id"}}`,
   and remove it from `not_exposed`.
2. `python tools\sop_to_icm.py apis`.
3. Add `set_default_address` to `icm/_config/roles/digital-assistant.json` → `actions`.
4. Add it to a stage's `## Allowed actions` (for example `31-address-save`), cite SOP-100 §6.1 in its Traceability, and remove the `SOP-100 §6.1` exclusion from `tools/coverage.json`.
5. `python tools\sop_to_icm.py check`, then restart the agent. The confirmation card and the executor work automatically from the manifest.

### Example 3: a new pipeline

1. Write the SOP (in `sop_content.js`), then build and ingest it.
2. Add `stages/70-…/CONTEXT.md` (and `71-…` for a write step), following an existing contract.
3. Add a row to the routing table in `icm/CONTEXT.md` and the new entry stage to `00-intake`'s Next list.
4. Add the SOP ID to `coverage.json` → `in_scope`, then run `check`.

## Mock limitations

- Address validation is a small ZIP table plus standardization rules, not a real CASS engine.
- Agent sessions live in memory, so restarting the agent clears them. Run folders stay on disk.
- There's no authentication. The customer drop-down stands in for sign-in.
- The services share one SQLite file. Each service owns its own tables.
