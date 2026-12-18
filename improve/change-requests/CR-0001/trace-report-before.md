# ICM traceability report
Generated 2026-12-17

## Stages

| Stage | Cites | Tools | Actions |
|---|---|---|---|
| 00-intake | SOP-010, SOP-200 | list_orders, get_customer_profile |  |
| 10-order-status | GUIDE-500, SOP-200 | list_orders, get_order, get_order_history |  |
| 20-tracking | SOP-300 | list_orders, get_order, get_shipments, track_package |  |
| 30-address-capture | SOP-100, SOP-110 | list_saved_addresses, validate_address |  |
| 31-address-save | SOP-100 | list_saved_addresses, list_orders | add_saved_address, update_saved_address |
| 40-cancel-check | SOP-400 | list_orders, get_order, get_eligibility, list_cancel_reasons |  |
| 41-cancel-submit | SOP-400 | get_order | cancel_order |
| 50-shipto-capture | SOP-110, SOP-410 | list_orders, get_order, get_eligibility, list_saved_addresses, validate_address |  |
| 51-shipto-submit | SOP-410 | get_order | change_ship_to |
| 60-qty-select | SOP-410 | list_orders, get_order, get_eligibility |  |
| 61-qty-submit | SOP-410 | get_order | change_quantity |
| 90-wrapup |  |  |  |

## Procedure coverage

### SOP-010 v3.0
- [x] SOP-010 §4.1
- [~] SOP-010 §4.2: excluded (phone/email verification; assistant users are signed in (role channel = signed-in-web))
- [~] SOP-010 §4.3: excluded (phone/email verification failure path; not applicable to signed-in web)

### SOP-100 v4.2
- [x] SOP-100 §5.1
- [x] SOP-100 §5.2
- [x] SOP-100 §5.3
- [x] SOP-100 §5.4
- [x] SOP-100 §5.5
- [x] SOP-100 §5.6
- [x] SOP-100 §5.7
- [~] SOP-100 §6.1: excluded (set-default is not delegated to the digital-assistant role; customer uses the Account page)
- [~] SOP-100 §6.2: excluded (delete is not delegated to the digital-assistant role; customer uses the Account page)

### SOP-110 v2.1
- [x] SOP-110 §5.1
- [x] SOP-110 §5.2
- [x] SOP-110 §5.3
- [x] SOP-110 §5.4
- [x] SOP-110 §5.5

### SOP-200 v3.5
- [x] SOP-200 §4.1
- [x] SOP-200 §4.2
- [x] SOP-200 §4.3
- [x] SOP-200 §4.4
- [x] SOP-200 §4.5

### SOP-300 v2.7
- [x] SOP-300 §4.1
- [x] SOP-300 §4.2
- [x] SOP-300 §4.3
- [x] SOP-300 §4.4
- [x] SOP-300 §4.5

### SOP-400 v5.0
- [x] SOP-400 §5.1
- [x] SOP-400 §5.2
- [x] SOP-400 §5.3
- [x] SOP-400 §5.4
- [x] SOP-400 §5.5
- [x] SOP-400 §5.6

### SOP-410 v3.3
- [x] SOP-410 §5.1
- [x] SOP-410 §5.2
- [x] SOP-410 §5.3
- [x] SOP-410 §5.4
- [x] SOP-410 §5.5
- [x] SOP-410 §5.6
- [x] SOP-410 §5.7
- [x] SOP-410 §6.1
- [x] SOP-410 §6.2
- [x] SOP-410 §6.3
- [x] SOP-410 §6.4
- [x] SOP-410 §6.5

## Problems

- 00-intake: DRIFT. Cites SOP-200 v3.4, but the source is v3.5
- 10-order-status: DRIFT. Cites SOP-200 v3.4, but the source is v3.5
- 10-order-status: DRIFT. Cites GUIDE-500 v1.6, but the source is v1.7
