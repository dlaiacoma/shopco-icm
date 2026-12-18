# How this chatbot improves itself: a worked example

> A real miss from a test session, followed all the way through to a shipped knowledge-base increment,
> then a **second round** driven by running the new tests on the live model. Every artifact is in this repo,
> and every step can be re-run.

| Round | Change requests | Found by | Fixed in |
|---|---|---|---|
| [1](#round-1-cr-0001-active-orders-leaves-out-orders-on-the-truck) | [CR-0001](improve/change-requests/CR-0001/CHANGE-REQUEST.md): "active orders" leaves out the order on the truck | Customer 👎 + `omitted_open_orders` detector | Knowledge (GUIDE-500 v1.7, SOP-200 v3.5) + API (`open=true`) |
| [2](#round-2-the-live-eval-finds-what-round-1-missed) | [CR-0002](improve/change-requests/CR-0002/CHANGE-REQUEST.md): intake answers instead of routing · [CR-0003](improve/change-requests/CR-0003/CHANGE-REQUEST.md): can't find an order by product | **Live eval of round 1** (3/5) + new `answered_in_intake` detector | Contract (least privilege) + API (`items`) + knowledge (SOP-200 v3.6) + **the compiler itself** |

---

## Round 1 (CR-0001): "active orders" leaves out orders on the truck

**The short version:** a customer asked *"what active orders do I have?"* and the assistant left out the order that was on the delivery truck. A thumbs-down and an automatic detector flagged it. The run trace showed **why**: no SOP defined "active order", and the API made filtering by one status the easiest move. The fix went into the **source of truth**: a new definition in GUIDE-500, a new rule in SOP-200, and an `open=true` API filter. The compiler then **refused to pass** until every stage citing the old SOP versions was updated. The failed conversation became **three permanent regression tests**.

```mermaid
flowchart LR
  A["1 · Miss<br/>customer 👎"] --> B["2 · Detect<br/>tools/triage.py"]
  B --> C["3 · Diagnose<br/>trace.jsonl + loaded context"]
  C --> D["4 · Propose<br/>change request (CR)"]
  D --> E{"Product / SOP owner<br/>approves?"}
  E -->|yes| F["5 · Increment<br/>SOP + API → recompile"]
  F --> G["check:<br/>DRIFT forces contract review"]
  G --> H["6 · Evaluate<br/>golden replays + regressions"]
  H --> I["7 · Ship & watch<br/>triage keeps running"]
  I -.-> B
  E -->|no / edit| D

  classDef human fill:#fff7ed,stroke:#f59e0b;
  class A,E human;
```

**The rule that makes this safe:** the system *detects, diagnoses and drafts*. **People approve.** The bot never edits its own SOPs, contracts or permissions.

---

## Step 1: The miss

Test session, customer **C-1002 James**, local model **qwen2.5:14b**:

> **Customer:** what status is this order in? SO-240155
> **Assistant:** Your order SO-240155 is currently out for delivery. …
> **Customer:** what active orders do I have?
> **Assistant:** You have one active order: **SO-240301** (Placed). ❌ *SO-240155 is missing*

The customer clicked **👎** and wrote *"It left out SO-240155, which is out for delivery right now."*

📁 [`improve/change-requests/CR-0001/evidence/replayed-run/`](improve/change-requests/CR-0001/evidence/replayed-run/): `transcript.md`, `trace.jsonl`, `feedback.jsonl`

<details><summary>Reproduce it without a GPU</summary>

`agent/test/repro-cr0001.ts` replays the observed model behavior with a scripted stand-in, so the rest of the loop can be demonstrated on any machine:

```bash
python -m services.run_services --reseed      # terminal 1
cd agent && npm run repro                     # terminal 2 (Windows: npm.cmd run repro)
```
</details>

## Step 2: Detect

Every conversation writes a run folder (`icm/runs/<session>/`) with `trace.jsonl` (each message, tool call and full tool result) and `feedback.jsonl` (👍/👎 from the chat). The triage script scans them with cheap deterministic detectors:

```bash
python tools/triage.py                                                        # all runs in icm/runs/
python tools/triage.py improve/change-requests/CR-0001/evidence/replayed-run  # just the CR-0001 evidence
```
```
triage  1 run(s), 2 finding(s)  ->  improve/triage-report.md
  ! [negative_feedback]   10-order-status: 👎 on: "You have one active order: SO-240301 …"
                          (comment: "It left out SO-240155, which is out for delivery right now")
  ! [omitted_open_orders] 10-order-status: Customer: "what active orders do I have?". list_orders was
                          filtered with {"status": "PLACED"}, so other open orders were never retrieved.
```

| Detector | Catches |
|---|---|
| `negative_feedback` | 👎 clicks, with the customer's comment |
| `omitted_open_orders` | A tool returned open orders that the reply never mentioned, or a status filter hid them |
| `tool_error` / `tool_denied` / `proposal_rejected` | Calls that failed, tools used outside a stage's contract, bad action proposals |

`omitted_open_orders` would have caught this **even without the 👎**. That matters because most unhappy customers don't click anything.

📁 [`evidence/triage-report.md`](improve/change-requests/CR-0001/evidence/triage-report.md)

## Step 3: Diagnose

Because ICM loads declared files rather than retrieved chunks, the run trace answers "why" directly:

```jsonc
{"type":"complete_stage","from":"00-intake","to":"10-order-status", …}
{"type":"user","text":"what active orders do I have?","stage":"10-order-status"}
{"type":"tool","name":"list_orders","input":{"status":"PLACED"},"ok":true,"stage":"10-order-status"}  // ← one status only
{"type":"reply","text":"You have one active order: …SO-240301…","stage":"10-order-status"}
```

The stage's `context` event lists exactly what the model was given: `SOP-200 §3, §4` · `GUIDE-500 §3, §4` · `voice.md`. None of it defines "active". The closest thing is GUIDE-500 §3's *"Customer can still"* column, where only PLACED/PROCESSING list actions.

Each failure goes into a bucket, and the bucket decides who owns the fix:

| Bucket | Owner | This case? |
|---|---|---|
| **Knowledge gap**: the SOP doesn't cover it | SOP owner / product | ✅ **Primary.** "Active order" is defined nowhere |
| **Tool gap**: the API makes the wrong answer easy | API team | ✅ **Contributing.** Single-value `status` filter, no description |
| Contract gap: the stage misses a step the SOP has | ICM maintainer | — |
| Routing: wrong pipeline | ICM maintainer | — |
| Model limitation: the rule was loaded and ignored | Platform | — (the rule didn't exist) |
| Infrastructure: context truncated, and so on | Platform | — |

## Step 4: Propose (what the product owner reviews)

The change request is written for someone who owns procedures, not code: evidence, root cause, the exact proposed wording, affected stages and how the fix will be verified.

📄 **[`improve/change-requests/CR-0001/CHANGE-REQUEST.md`](improve/change-requests/CR-0001/CHANGE-REQUEST.md)**

The proposed knowledge (approved as written):

> **GUIDE-500 §2.1 (new):** An *open order* is any order that is not DELIVERED or CANCELLED: PLACED, PROCESSING, PACKED, SHIPPED and OUT_FOR_DELIVERY. Customers may call these active, current, pending, in-progress or "on the way" orders. An order that is out for delivery is open.
>
> **SOP-200 §3.6 (new):** When the customer asks about their open, active, current or pending orders, list EVERY open order (GUIDE-500 §2.1), newest first, each with its status. Do not limit the list to orders that can still be changed. Retrieve them with the open-orders lookup in §4.1, never with a single-status filter.

## Step 5: Increment the knowledge base

| # | What | Command / file |
|---|---|---|
| 5a | Edit the SOP content and **bump versions**: GUIDE-500 1.6 → **1.7**, SOP-200 3.4 → **3.5**, with revision-history rows citing CR-0001 | `tools/sop_content.js` |
| 5b | Regenerate the Word SOPs | `cd tools && npm install && node build_sops.js` |
| 5c | API team: add `open=true` to the order list, plus descriptions that steer away from `status` (Order Status Service **v1.1.0**) | `services/order_status_service.py` |
| 5d | Recompile the knowledge and tool manifest | `python tools/sop_to_icm.py ingest` · `apis` |
| 5e | Check. **It fails on purpose:** | `python tools/sop_to_icm.py check` |

```
check   3 problem(s)  ->  icm/_build/trace-report.md
  ! 00-intake: DRIFT. Cites SOP-200 v3.4, but the source is v3.5
  ! 10-order-status: DRIFT. Cites SOP-200 v3.4, but the source is v3.5
  ! 10-order-status: DRIFT. Cites GUIDE-500 v1.6, but the source is v1.7
```

This is the most important moment in the loop. **The compiler won't let the new knowledge ship until someone reviews every stage that depends on it.** Updating the SOP alone isn't enough: a stage that doesn't *load* §2.1 would never see it.

| # | What | File |
|---|---|---|
| 5f | `10-order-status`: load GUIDE-500 **§2**, add the open-orders step (`list_orders` with `open: true`, never `status`), cite v1.7 / v3.5 | `icm/stages/10-order-status/CONTEXT.md` |
| 5g | `00-intake`: route open-orders questions to `10-order-status`, cite SOP-200 v3.5 §3.6 | `icm/stages/00-intake/CONTEXT.md` |
| 5h | Routing table mentions open/active/pending orders | `icm/CONTEXT.md` |
| 5i | `check` again → **0 problems** | [`check-after.txt`](improve/change-requests/CR-0001/check-after.txt) |

📁 Full diffs: [`diff-knowledge.patch`](improve/change-requests/CR-0001/diff-knowledge.patch) · [`diff-contracts.patch`](improve/change-requests/CR-0001/diff-contracts.patch)

## Step 6: Evaluate

The failed conversation becomes permanent test cases in [`improve/evals/cases/`](improve/evals/cases/):

| Case | Checks |
|---|---|
| `cr0001-james-active-orders` | Replays the exact 3-message conversation. The final reply must name SO-240155 **and** SO-240301, must not name the cancelled SO-239990, and `list_orders` must not be called with `status` |
| `cr0001-maria-open-orders` | Same intent, a customer with three open orders |
| `cr0001-priya-not-arrived` | Synonym check: "haven't arrived yet" |
| `regression-tracking-shoes` | Tracking still works |
| `regression-cancel-packed` | A PACKED order still can't be cancelled |

```bash
python -m services.run_services --reseed    # evals assume fresh dummy data
cd agent && npm run eval                    # all cases, against your configured model
npm run eval -- cr0001                      # just this CR's cases
```

Each run writes `improve/evals/results/<date>-<model>.md`. Commit it, so the repo shows the before/after record.

| Verification | Result |
|---|---|
| Golden case vs **replay of the observed behavior** | ❌ `list_orders called with status="PLACED"` · `final reply missing "SO-240155"` (the case catches the bug) |
| `GET /customers/C-1002/orders?open=true` | ✅ SO-240301 (PLACED) + SO-240155 (OUT_FOR_DELIVERY), cancelled order excluded |
| Stage `10-order-status` now loads GUIDE-500 §2.1 + SOP-200 §3.6 | ✅ L3 context ~680 → ~920 tokens |
| `sop_to_icm.py check` | ✅ 0 problems |
| Smoke test (unrelated cancel pipeline) | ✅ passes |
| **Live model after the change** | **3/5**. The `open=true` fix worked, but the traces showed a different problem. See [Round 2](#round-2-the-live-eval-finds-what-round-1-missed) |

## Step 7: Ship and watch

Restart the agent to load the new contracts. Triage keeps running over new conversations. If `omitted_open_orders` stays quiet, CR-0001 is closed. If it fires again, the trace will show whether the model ignored a rule it was given (model limitation) or found another gap.

Two smaller observations went into the CR as follow-ups rather than fixes, because one data point isn't a pattern: raw `**Markdown**` in replies (candidate **CR-0002**), and the greeting turn not looking up an order number.

---

## Round 2: the live eval finds what round 1 missed

After CR-0001 shipped, the golden cases were run against the live model (`qwen2.5:14b`):

```
eval  5 case(s)  provider=local model=qwen2.5:14b
FAIL  cr0001-james-active-orders       - final reply missing "SO-240155"
PASS  cr0001-maria-open-orders
PASS  cr0001-priya-not-arrived
PASS  regression-cancel-packed
FAIL  regression-tracking-shoes        - final reply mentions none of ["UPS","FedEx"] …
3/5 passed
```

📁 [`improve/evals/results/2026-12-18-03-33-qwen2.5_14b.md`](improve/evals/results/2026-12-18-03-33-qwen2.5_14b.md) · the five real run folders: [`CR-0002/evidence/live-eval-qwen2.5-14b/`](improve/change-requests/CR-0002/evidence/live-eval-qwen2.5-14b/)

### What the traces showed

**CR-0001's fix worked where it was aimed**: the model now called `list_orders({"open": true})` and got both orders back. **But the wrong stage answered**:

```
USER   00-intake  what active orders do I have?
TOOL   00-intake  list_orders {"open": true}  → [SO-240301 PLACED, SO-240155 OUT_FOR_DELIVERY]
REPLY  00-intake  "You have one active order: SO-240301 …"
```

`00-intake` is meant to route. It had `list_orders` (to resolve vague references), so it had the **data** to answer but not the **rules**. SOP-200 §3.6 is only loaded in `10-order-status`. Looking at all five runs:

| Case | Eval result | Stage that answered |
|---|---|---|
| james-active-orders | ❌ | 00-intake |
| maria-open-orders | ✅ | **00-intake** (passed by luck) |
| priya-not-arrived | ✅ | **00-intake**. It also wrongly said SO-240205 was "out for delivery" ❗ |
| tracking-shoes | ❌ | 00-intake (asked for the order number) |
| cancel-packed | ✅ | 40-cancel-check ✔ |

> **Lesson 1: check the process, not just the output.** Two cases passed for the wrong reason. The eval format now has `must_reach_stages`, and every order case asserts which stage answered.

The tracking failure had a second cause: **`list_orders` didn't return item names**, so "running shoes" couldn't be matched to SO-240190 without opening every order. No detector caught this one, because the reply was polite and well-formed. Only the golden case did.

### The two change requests

| | [CR-0002](improve/change-requests/CR-0002/CHANGE-REQUEST.md): intake overreach | [CR-0003](improve/change-requests/CR-0003/CHANGE-REQUEST.md): find order by product |
|---|---|---|
| Bucket | Contract gap (stage overreach) | Tool gap + knowledge gap |
| Fix | `00-intake` gets **no tools**: router-only, passes `order_id` + `order_hint` | Order Status API v1.2 adds `items`. SOP-200 v3.6 §4.1 adds "identify by product". Entry stages resolve `order_hint` against item names |
| SOP change? | No (contract only) | Yes (SOP-200 3.5 → 3.6) |
| New detector / assertion | `answered_in_intake`, `must_reach_stages` | — (caught by eval only) |
| New golden cases | `cr0002-bare-order-number`, `cr0002-status-routes` | `cr0003-track-by-product`, `cr0003-cancel-by-product` |

> **Lesson 2: when a model ignores an instruction, remove the capability rather than repeat the instruction more firmly.** Intake's contract already said "route". Taking away `list_orders` makes answering in intake impossible, not just discouraged. That holds for any model, large or small.

### The compiler improved too

Bumping SOP-200 to v3.6 flagged DRIFT on `00-intake` and `10-order-status`, as expected. But `40-cancel-check` *loaded* SOP-200 §4.1 without *citing* it, so it was never flagged. The check had a blind spot: it trusted the Traceability table. `sop_to_icm.py check` now also requires **every SOP a stage loads to be cited**. On its first run it found **two latent gaps from CR-0001**: `00-intake` and `20-tracking` had been loading GUIDE-500 without citing it, so the v1.7 bump never sent them for review.

```
check   5 problem(s)
  ! 00-intake: DRIFT. Cites SOP-200 v3.5, but the source is v3.6
  ! 00-intake: loads GUIDE-500 but doesn't cite it in Traceability, so version drift can't be detected
  ! 10-order-status: DRIFT. Cites SOP-200 v3.5, but the source is v3.6
  ! 20-tracking: loads GUIDE-500 but doesn't cite it in Traceability, so version drift can't be detected
  ! 40-cancel-check: loads SOP-200 but doesn't cite it in Traceability, so version drift can't be detected
```

> **Lesson 3: the improvement tooling is part of what improves.** Each round can show a blind spot in the detectors, the evals or the compiler.

### Round 2 results

| Verification | Result |
|---|---|
| Triage on the five live runs | `answered_in_intake` × 4, `omitted_open_orders` × 1 ([report](improve/change-requests/CR-0002/evidence/triage-report.md)) |
| Intake offered only `complete_stage` | ✅ (smoke test asserts it) |
| Scripted flow "Where's my daypack?" → `20-tracking` finds SO-240120 via `order_hint` + item names | ✅ |
| `check` | ✅ 0 problems |
| Golden suite | Now **9 cases** (5 existing with stage assertions + 4 new) |
| **Live model after round 2** | Reseed, `npm run eval`, and commit the results file next to the round-1 file |

---

## Who does what

| Role | In this loop |
|---|---|
| **Customer** | Clicks 👍/👎 (optional; the detectors work without it) |
| **Triage (automated)** | Runs the detectors on every conversation and groups findings |
| **ICM maintainer** | Diagnoses from traces, drafts the CR, updates stage contracts after DRIFT |
| **Product / SOP owner** | Approves the *wording* of the knowledge change. Owns the Word SOPs |
| **API team** | Ships tool-gap fixes (here, `open=true`) |
| **CI** | `sop_to_icm.py check` plus `npm run eval`. Nothing merges with drift or failing cases |

## Why this works better in ICM than in a prompt-only or RAG bot

- **Diagnosis is a lookup, not an investigation.** The trace names the stage, the exact SOP sections loaded and every tool input. ([Comparison with RAG →](docs/AGENTIC-VS-RAG.md))
- **Fixes land in the source of truth.** The next person reading SOP-200 gets the same rule the bot does.
- **The compiler enforces follow-through.** Version drift blocks the build until every dependent stage is reviewed.
- **Every miss becomes a test**, so the same failure can't come back unnoticed.

## Try it yourself: CR-0002

Use the Markdown issue to run the loop end to end:
1. Chat with the assistant and 👎 a reply that shows raw `**asterisks**`.
2. `python tools/triage.py`, then find the finding and open the run's `trace.jsonl`.
3. Decide the bucket. Is it the model ignoring CLAUDE.md's plain-text rule, or a UI gap?
4. Copy `improve/change-requests/CR-0001/` as a template, write CR-0002, make the change, add a golden case, and run `check` + `eval`.
