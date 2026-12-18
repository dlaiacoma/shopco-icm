# Triage report (2026-12-17)

Scanned **1** conversation run(s). **2** finding(s).

| Detector | Count |
|---|---|
| negative_feedback | 1 |
| omitted_open_orders | 1 |

| Run | Stage | Detector | Suggested bucket | Detail |
|---|---|---|---|---|
| `2026-12-18-C-1002-84c3cc` | 10-order-status | negative_feedback | needs diagnosis | 👎 on: "You have one active order: SO-240301 …" (comment: "It left out SO-240155, which is out for delivery right now") |
| `2026-12-18-C-1002-84c3cc` | 10-order-status | omitted_open_orders | knowledge gap + tool gap (status filter) | Customer: "what active orders do I have?". list_orders was filtered with {"status": "PLACED"}, so other open orders were never retrieved. Reply named ['SO-240301']. |

Next: diagnose each cluster from the run's `trace.jsonl` and the stage's loaded context, then write a change request (see `improve/change-requests/`).
