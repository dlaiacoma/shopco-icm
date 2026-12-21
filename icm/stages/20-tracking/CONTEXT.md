# Stage 20-tracking: Shipment location, ETA and delivery problems

## Mode
single-turn

Answers one question per visit. When the customer sends the next message, the runtime returns to `00-intake` so it's routed fresh (CR-0005).

## Inputs
| Layer | File/Location | Section/Scope | Why |
|---|---|---|---|
| L3 | sources/SOP-300.md | §3, §4, §5 | tracking rules, procedure, escalation table |
| L3 | sources/SOP-200.md | §3.3, §4.1 | identifying the order by number or by product |
| L3 | sources/GUIDE-500.md | §4 | carriers and transit times |
| L3 | _config/voice.md | all | never over-promise dates |
| L4 | runs/{run}/00-intake/output.json | all | which order or tracking number |

## Allowed tools
- list_orders
- get_order
- get_shipments
- track_package

## Required lookups
At least one must succeed in this stage visit before any text-only reply. The runtime enforces this (CR-0005). Never answer from memory or earlier messages.
- get_shipments
- track_package
- get_order
- list_orders

## Allowed actions
(none)

## Process
1. Identify the order per SOP-200 §4.1: use `order_id` from intake's output; if it's null, call `list_orders` and match intake's `order_hint` (the customer's words, e.g. "running shoes") against each order's `items`. If exactly one matches, use it and tell the customer which order you found. Then get its shipments (`get_shipments`), or use a tracking number the customer gave (`track_package`).
2. No shipments means the order hasn't shipped ("where is my …" questions are routed here even before shipping). Give its status per SOP-200 (use `get_order`) and say tracking appears once it ships (SOP-300 §4.3).
3. Report carrier, tracking number, latest scan (place and time) and estimated delivery (SOP-300 §3.1). Include the carrier link as a plain URL (§3.2).
4. EXCEPTION: explain the scan and the updated date. Never promise an earlier date (§3.3).
5. Late by more than 2 business days with no scan, or delivered but not received after the waiting period: you cannot open a claim. Explain the next step and refer them to a Customer Care specialist for Carrier Claims (SOP-300 §3.4, §3.5, §5), with the order number and tracking number to have ready. Never offer a refund or reshipment.
6. `complete_stage` back to `00-intake` once the question is answered.

## Outputs
| Artifact | Location | Format |
|---|---|---|
| output.json | runs/{run}/20-tracking/ | `{ "order_id", "tracking_number"\|null, "shipment_status"\|null, "escalation": null\|"carrier_claims"\|"returns" }` |

## Next
- `00-intake`

## Traceability
| Doc | Version | Sections |
|---|---|---|
| SOP-300 | 2.7 | 4.1-4.5, 3, 5 |
| SOP-200 | 3.6 | 4.1 |
| GUIDE-500 | 1.8 | 4 |
