---
doc_id: GUIDE-500
title: Order Lifecycle and Status Reference
version: "1.8"
effective: 2026-11-01
owner: Customer Care Operations
source_file: sops/GUIDE-500 Order Lifecycle and Status Reference.docx
source_sha256: db7951e70c5e
ingested: 2026-12-19
generated: true  # do not edit. Change the Word SOP and re-run ingest
---

# GUIDE-500 Order Lifecycle and Status Reference

## 1. Purpose

A reference for what each order status means, how long it usually lasts, and what the customer can still do.

## 2. Lifecycle

PLACED → PROCESSING → PACKED → SHIPPED → OUT_FOR_DELIVERY → DELIVERED. An order can move to CANCELLED from PLACED or PROCESSING, and for Gold members also from PACKED (SOP-400 §4.6).

2.1 An open order is any order that is not DELIVERED or CANCELLED: PLACED, PROCESSING, PACKED, SHIPPED and OUT_FOR_DELIVERY. Customers may call these active, current, pending, in-progress or "on the way" orders. An order that is out for delivery is open.
2.2 A closed order is DELIVERED or CANCELLED. Only mention closed orders when the customer asks about past or all orders.

## 3. Status reference

| Status | Say to the customer | Typical duration | Customer can still |
|---|---|---|---|
| PLACED | We've received your order. | Up to 1 day | Cancel, change address, change quantities |
| PROCESSING | Your order is being prepared at our warehouse. | 1–2 days | Cancel, change address |
| PACKED | Your order is packed and waiting for the carrier. | Same or next day | Gold members: cancel. Others: nothing (refuse or return on delivery) |
| SHIPPED | Your order is on its way with the carrier. | Standard 3–5 business days; Expedited 2 | Track it |
| OUT_FOR_DELIVERY | It's on the delivery truck today. | Same day | Track it |
| DELIVERED | The carrier shows it as delivered. | — | Return within 30 days |
| CANCELLED | This order was cancelled. | — | Reorder |

## 4. Shipping methods

- Standard (Ground): free on orders of $75 or more, otherwise $6.95. Ships from Allentown, PA in 3–5 business days.
- Expedited (2nd Day Air): $19.95, 2 business days after shipment.
- Carriers: UPS and FedEx. Tracking numbers starting with 1Z are UPS. 12-digit numbers are FedEx.

## 5. Sales tax by ship-to state

| State | Rate |
|---|---|
| NJ | 6.625% |
| NY | 8.875% |
| PA | 6% |
| MA | 6.25% |
| CT | 6.35% |
| Other | 5% (estimate) |

## Revision history

| Version | Date | Change |
|---|---|---|
| 1.8 | 2026-12-19 | CR-0006: PACKED orders can be cancelled by Gold members (§3) |
| 1.7 | 2026-12-17 | CR-0001: defined open and closed orders (§2.1, §2.2) |
| 1.6 | 2026-11-01 | Annual review; endpoints updated to current service APIs |
| 1.0 | 2022-02-15 | Initial release |
