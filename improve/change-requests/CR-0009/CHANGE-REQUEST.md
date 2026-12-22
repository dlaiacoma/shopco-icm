# CR-0009 (ICM): loops and blank replies

| | |
|---|---|
| **Status** | Changed, with regression tests that replay the failure. **Live confirmation is pending**: rerun the benchmark |
| **Raised** | 2026-12-21, first run of the 10-question benchmark (`improve/benchmarks/testset/2026-12-22-02-31-36.json`) |
| **Affects** | `agent/src/runtime.ts`, `agent/src/bench.ts`, the test set, eval and triage metrics |

## 1. What happened

On 2 of 10 questions ("Why is it late though?" and "What else do I have coming?") ICM made 12 model calls, took 40 s and 34 s, and sent a **blank reply**. Those two replies used 85,691 of ICM's 265,610 input tokens (32%).

In one response the model called a lookup **and** `complete_stage`, before seeing the lookup's result. The runtime accepted both. The stage closed with invented values (`SO-123457`, `1Z12345E6789012345`), the customer had no answer, intake routed the same question again, and this repeated until the 12-step limit.

**Bucket:** runtime gap. The stage contract says to finish "once the question is answered", but nothing enforced it.

## 2. Change

| Guard | Rule |
|---|---|
| `premature_finish` | `complete_stage` is rejected, and its output not saved, if it comes with the stage's first lookup, or if a single-turn stage returns to intake without answering. After 3 rejections in a turn the runtime gives up |
| `loop_stopped` | A single-turn stage that finished can't be entered again in the same turn |
| `no_reply` | If a turn would end with no text and no confirmation card, the customer gets a short apology with the Customer Care number |

Hand-offs between stages, and a finish sent together with the answer, work as before.

**Grading (test set v2):** a blank reply always fails; a wrong statement can be corrected by the follow-up; q04 accepts "tent" as well as the order number; q10 must go straight to Customer Care (in v1, RAG passed after trying to cancel the order). Compare only runs that used the same version.

## 3. Tests

`npm run test:guards` cases 4-6: the live failure is answered in 3 model calls (was 12). A model that never answers is stopped after 5 calls with the fallback message. A normal hand-off is untouched.

## 4. Live check

Run the benchmark with "Ask 3 times". There should be no blank replies, and no question should need more than about 8 model calls.
