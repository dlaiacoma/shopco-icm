---
service: order-mgmt
title: Order Management Service
version: "1.1.0"
generated: true
---

# Order Management Service

Cancel orders, change shipping address and item quantities.

### get_eligibility: GET /orders/{order_id}/eligibility
Kind: **read tool**  
Source op: `GET /orders/{oid}/eligibility`

What can be changed on this order right now, and why not.

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |

### list_cancel_reasons: GET /cancel-reasons
Kind: **read tool**  
Source op: `GET /cancel-reasons`

Cancel Reasons

### cancel_order: POST /orders/{order_id}/cancel
Kind: **WRITE action (human-confirmed)**  
Source op: `POST /orders/{oid}/cancel`

Cancel

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |
| reason | string | yes |
| note | string/null |  |

### change_ship_to: PUT /orders/{order_id}/shipping-address
Kind: **WRITE action (human-confirmed)**  
Source op: `PUT /orders/{oid}/shipping-address`

Change Ship To

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |
| ship_name | string/null |  |
| line1 | string | yes |
| line2 | string/null |  |
| city | string | yes |
| state | string | yes |
| zip | string | yes |

### change_quantity: PATCH /orders/{order_id}/items/{item_id}
Kind: **WRITE action (human-confirmed)**  
Source op: `PATCH /orders/{oid}/items/{item_id}`

Change Qty

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |
| item_id | integer | yes |
| qty | integer | yes |
