---
service: tracking
title: Tracking Service
version: "1.0.0"
generated: true
---

# Tracking Service

Carrier shipments and tracking scan events.

### get_shipments: GET /orders/{order_id}/shipments
Kind: **read tool**  
Source op: `GET /orders/{oid}/shipments`

All shipments for an order. Empty list = not shipped yet.

| Param | Type | Required |
|---|---|---|
| order_id | string | yes |

### track_package: GET /tracking/{tracking_number}
Kind: **read tool**  
Source op: `GET /tracking/{tracking_number}`

Track

| Param | Type | Required |
|---|---|---|
| tracking_number | string | yes |
