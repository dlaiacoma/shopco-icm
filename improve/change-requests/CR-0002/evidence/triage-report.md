# Triage report (2026-12-17)

Scanned **5** conversation run(s). **5** finding(s).

| Detector | Count |
|---|---|
| answered_in_intake | 4 |
| omitted_open_orders | 1 |

| Run | Stage | Detector | Suggested bucket | Detail |
|---|---|---|---|---|
| `2026-12-18-C-1001-78331f` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "What orders do I have open right now?". Intake replied without routing after calling ['list_orders']: "I found your open orders, Maria. Here they are:

- Order SO-240311, placed on Dec 17, total $170.05," |
| `2026-12-18-C-1002-5cd750` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "what status is this order in? SO-240155". Intake replied without routing after calling ['list_orders']: "Your order SO-240155 is currently out for delivery.

Would you like to know the status of another or" |
| `2026-12-18-C-1002-5cd750` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "what active orders do I have?". Intake replied without routing after calling ['list_orders']: "You have one active order:

- **Order Number:** SO-240301
- **Status:** Placed
- **Total:** $581.86
" |
| `2026-12-18-C-1002-5cd750` | 00-intake | omitted_open_orders | knowledge gap | Customer: "what active orders do I have?". Reply named ['SO-240301'] but left out open order(s) ['SO-240155']. list_orders called with {}. |
| `2026-12-18-C-1003-98f9b8` | 00-intake | answered_in_intake | contract gap (stage overreach) | Customer: "Which of my orders haven't arrived yet?". Intake replied without routing after calling ['list_orders']: "I see you have two orders that haven't arrived yet:

1. Order number SO-240270, placed on Dec 16, wi" |

Next: diagnose each cluster from the run's `trace.jsonl` and the stage's loaded context, then write a change request (see `improve/change-requests/`).
