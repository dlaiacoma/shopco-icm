# Layer 1: Routing (read on entry)

Every conversation starts in `00-intake`. Intake is a **router only**: it has no data tools, works out what the customer wants, and routes to the pipeline below, passing any order number (`order_id`) and the customer's description of the order (`order_hint`). After a pipeline finishes, control returns to `00-intake`, which handles the next request in the queue or asks if there's anything else.

| Customer intent | Pipeline (stages in order) | SOPs |
|---|---|---|
| What's the status of my order / which orders are open (active, pending) | `10-order-status` | SOP-200, GUIDE-500 |
| **Where is my order / package / <product>** · tracking · late or missing delivery | `20-tracking` (reports status if not shipped) | SOP-300, SOP-200 |
| Add or change a saved address (moved, new address) | `30-address-capture` → `31-address-save` | SOP-100, SOP-110 |
| Cancel an order | `40-cancel-check` → `41-cancel-submit` | SOP-400 |
| Ship an order to a different address | `50-shipto-capture` → `51-shipto-submit` | SOP-410 §5, SOP-110 |
| Change quantity / remove an item from an order | `60-qty-select` → `61-qty-submit` | SOP-410 §6 |
| Conversation ending | `90-wrapup` | none |

## Multiple requests
If the customer asks for several things, record them all in intake's `queue` in a sensible order and do them one at a time. Example: "I moved. Update my address and send my open order there" becomes `30-address-capture`, then `50-shipto-capture`.

## Cross-pipeline handoffs required by SOP
- After a saved address changes, ask about open orders (SOP-100 §4.5). If the customer wants them re-addressed, go to `50-shipto-capture`.
- After an order's ship-to changes, offer to update saved addresses (SOP-410 §4.3). If the customer wants that, go to `30-address-capture`.
- If a cancel is really a change (size, quantity, address), offer `60-qty-select` or `50-shipto-capture` first (SOP-400 §4.4).
