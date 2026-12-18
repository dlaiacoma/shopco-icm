# Eval results: qwen2.5:14b (local)

2026-12-18T03:33:53.162Z. **3/5 passed**

| Case | Result | Failures | Run folder |
|---|---|---|---|
| cr0001-james-active-orders | ❌ fail | final reply missing "SO-240155" | `icm/runs/2026-12-18-C-1002-5cd750` |
| cr0001-maria-open-orders | ✅ pass |  | `icm/runs/2026-12-18-C-1001-78331f` |
| cr0001-priya-not-arrived | ✅ pass |  | `icm/runs/2026-12-18-C-1003-98f9b8` |
| regression-cancel-packed | ✅ pass |  | `icm/runs/2026-12-18-C-1003-818406` |
| regression-tracking-shoes | ❌ fail | final reply mentions none of ["UPS","FedEx"]; final reply mentions none of ["SO-240190","1Z","tracking"] | `icm/runs/2026-12-18-C-1001-1ccf7b` |

## Final replies

### cr0001-james-active-orders

```
You have one active order:

- **Order Number:** SO-240301
- **Status:** Placed
- **Total:** $581.86
- **Placed On:** Dec 17, 2026

Would you like to know more about this order or do you need assistance with something else?
```

### cr0001-maria-open-orders

```
I can help with that, Maria. Let me check your open orders.
I found your open orders, Maria. Here they are:

- Order SO-240311, placed on Dec 17, total $170.05, status: PLACED
- Order SO-240288, placed on Dec 16, total $169.53, status: PROCESSING
- Order SO-240190, placed on Dec 12, total $166.34, status: SHIPPED

Would you like more information on any of these orders?
```

### cr0001-priya-not-arrived

```
I can help with that, Priya. Let me check your recent orders.
I see you have two orders that haven't arrived yet:

1. Order number SO-240270, placed on Dec 16, with a total of $203.65. It's currently packed and should be shipped soon.
2. Order number SO-240205, placed on Dec 13, with a total of $164.19. It's currently shipped and out for delivery.

Would you like more information on either of these orders?
```

### regression-cancel-packed

```
Priya, your order SO-240270 is currently in the PACKED status, which means it's ready to be picked up by the carrier and can no longer be cancelled. If you still want to cancel it, you would need to refuse the delivery or return the items once they are delivered. Would you like to explore other options or do you need help with anything else?
```

### regression-tracking-shoes

```
I need a bit more information to help you. Could you please provide the order number or the date you placed the order? If you're not sure, I can list your recent orders for you.
```
