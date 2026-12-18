---
service: order-status
title: Order Status Service
version: "1.2.0"
generated: true
---

# Order Status Service

Read-only order lookup, line items and status history.

### list_orders: GET /customers/{customer_id}/orders
Kind: **read tool**  
Source op: `GET /customers/{cid}/orders`

A customer's orders, newest first, with item names.
v1.1 (CR-0001): `open` filter. v1.2 (CR-0003): `items` (names) so an order can be found by product.

Injected by runtime: customer_id

| Param | Type | Required |
|---|---|---|
| open | boolean |  |
| status | string/null |  |

### get_order: GET /orders/{order_id}
Kind: **read tool**  
Source op: `GET /orders/{oid}`

Get Order

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |

### get_order_history: GET /orders/{order_id}/history
Kind: **read tool**  
Source op: `GET /orders/{oid}/history`

Order History

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |
