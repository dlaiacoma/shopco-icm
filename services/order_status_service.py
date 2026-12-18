"""Order Status Service (port 8002): read-only view of orders, line items and status history."""
from fastapi import HTTPException, Query

from services.common.app import create_app
from services.common.db import connect, row, rows

app = create_app("Order Status Service", "Read-only order lookup, line items and status history.", version="1.2.0")

CLOSED = ("DELIVERED", "CANCELLED")

STATUS_DESCRIPTIONS = {
    "PLACED": "Order received. Payment not yet captured. Can still be changed or cancelled.",
    "PROCESSING": "Payment authorized and order sent to the warehouse. Can still be cancelled or re-addressed.",
    "PACKED": "Packed and waiting for carrier pickup. Can no longer be changed or cancelled.",
    "SHIPPED": "With the carrier. See tracking for location.",
    "OUT_FOR_DELIVERY": "On the delivery vehicle today.",
    "DELIVERED": "Delivered by the carrier.",
    "CANCELLED": "Cancelled. Any authorization has been released.",
}


def _order(db, oid: str) -> dict:
    o = row(db.execute("SELECT * FROM orders WHERE id=?", (oid.upper(),)))
    if not o:
        raise HTTPException(404, f"Order {oid} not found")
    o["items"] = rows(db.execute("SELECT * FROM order_items WHERE order_id=? ORDER BY id", (o["id"],)))
    o["status_description"] = STATUS_DESCRIPTIONS.get(o["status"], "")
    return o


@app.get("/statuses", tags=["reference"])
def statuses():
    return STATUS_DESCRIPTIONS


@app.get("/customers/{cid}/orders", tags=["orders"])
def customer_orders(
    cid: str,
    open: bool = Query(False, description="true = only open orders (anything not DELIVERED or CANCELLED, "
                                         "per GUIDE-500 §2.1). Use this for 'active/open/pending orders'."),
    status: str | None = Query(None, description="Exact single status, e.g. SHIPPED. Do NOT use this to find "
                                                 "open/active orders; use open=true."),
):
    """A customer's orders, newest first, with item names.
    v1.1 (CR-0001): `open` filter. v1.2 (CR-0003): `items` (names) so an order can be found by product."""
    q = "SELECT id, placed_at, status, total, shipping_method, updated_at FROM orders WHERE customer_id=?"
    args: list = [cid]
    if open:
        q += f" AND status NOT IN ({','.join('?' * len(CLOSED))})"
        args += list(CLOSED)
    if status:
        q += " AND status=?"
        args.append(status.upper())
    with connect() as db:
        out = rows(db.execute(q + " ORDER BY placed_at DESC", args))
        for o in out:
            o["item_count"] = db.execute(
                "SELECT COALESCE(SUM(qty),0) FROM order_items WHERE order_id=?", (o["id"],)).fetchone()[0]
            o["items"] = [r[0] for r in db.execute(
                "SELECT name FROM order_items WHERE order_id=? ORDER BY id", (o["id"],)).fetchall()]
        return out


@app.get("/orders/{oid}", tags=["orders"])
def get_order(oid: str):
    with connect() as db:
        return _order(db, oid)


@app.get("/orders/{oid}/history", tags=["orders"])
def order_history(oid: str):
    with connect() as db:
        _order(db, oid)
        return rows(db.execute(
            "SELECT ts, status, note, actor FROM order_events WHERE order_id=? ORDER BY ts, id", (oid.upper(),)))
