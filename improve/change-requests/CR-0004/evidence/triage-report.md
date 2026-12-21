# Triage report (2026-12-17)

Scanned **9** conversation run(s). **4** finding(s).

| Detector | Count |
|---|---|
| answered_in_intake | 3 |
| answered_without_lookup | 1 |

| Run | Stage | Detector | Suggested bucket | Detail |
|---|---|---|---|---|
| `2026-12-18-C-1001-8c222b` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "Where are my running shoes?". Intake replied without routing: "I can help with that, Maria. Could you please provide me with the order number for your running shoe" |
| `2026-12-18-C-1002-c27e05` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "SO-240155". Intake replied without routing: "Hello James, it looks like you have an order number. Could you tell me what you'd like to know about" |
| `2026-12-18-C-1002-c27e05` | 10-order-status | answered_without_lookup | model limitation / grounding | Customer: "what active orders do I have?". Replied with no get_order/list_orders call this turn: "I've checked your account and your only active order is SO-240155, which is currently **OU" |
| `2026-12-18-C-1002-eb6d99` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "SO-240155". Intake replied without routing: "Hi James, it looks like you have an order number. Could you tell me what you'd like to know about or" |

Next: diagnose each cluster from the run's `trace.jsonl` and the stage's loaded context, then write a change request (see `improve/change-requests/`).
