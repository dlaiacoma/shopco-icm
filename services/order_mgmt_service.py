"""Order Management Service (port 8004): change or cancel orders that have not shipped.

Business rules (mirrors SOP-400 / SOP-410):
  cancel            -> status PLACED or PROCESSING; Gold members also PACKED (v1.1, CR-0006 / SOP-400 §4.6)
  change ship-to    -> status PLACED or PROCESSING, address must validate, no PO boxes
  change quantities -> status PLACED only, 1-5 per line, can't remove the last line (cancel instead)
"""
import os

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, Field

from services.common.app import create_app
from services.common.db import connect, now_iso, row, rows
from services.seed import totals

app = create_app("Order Management Service", "Cancel orders, change shipping address and item quantities.", version="1.1.0")

ADDRESS_SVC = os.environ.get("ADDRESS_SVC_URL", "http://127.0.0.1:8001")

CANCELLABLE = {"PLACED", "PROCESSING"}
GOLD_CANCELLABLE = CANCELLABLE | {"PACKED"}  # CR-0006: Gold members can cancel until the order ships
READDRESSABLE = {"PLACED", "PROCESSING"}
EDITABLE_ITEMS = {"PLACED"}
CANCEL_REASONS = ["ORDERED_BY_MISTAKE", "FOUND_BETTER_PRICE", "DELIVERY_TOO_SLOW",
                  "NO_LONGER_NEEDED", "WRONG_ITEM_OR_SIZE", "OTHER"]
MAX_QTY = 5


class Actor(BaseModel):
    actor: str = Field("customer", description="Who made the change, for the audit trail",
                       examples=["csr-portal", "chatbot:user-confirmed"])


class CancelIn(Actor):
    reason: str = Field(..., examples=["NO_LONGER_NEEDED"])
    note: str | None = None


class ShipToIn(Actor):
    ship_name: str | None = None
    line1: str
    line2: str | None = None
    city: str
    state: str
    zip: str


class QtyIn(Actor):
    qty: int = Field(..., ge=0, le=MAX_QTY, description="0 removes the line")


def _tier(customer_id: str) -> str:
    try:
        r = httpx.get(f"{ADDRESS_SVC}/customers/{customer_id}", timeout=5)
        return r.json().get("tier", "Standard") if r.is_success else "Standard"
    except httpx.HTTPError:
        return "Standard"  # fail closed: the stricter rule applies if the tier can't be read


def cancellable_for(order: dict) -> set[str]:
    return GOLD_CANCELLABLE if _tier(order["customer_id"]) == "Gold" else CANCELLABLE


def _order(db, oid: str) -> dict:
    o = row(db.execute("SELECT * FROM orders WHERE id=?", (oid.upper(),)))
    if not o:
        raise HTTPException(404, f"Order {oid} not found")
    return o


def _event(db, oid, status, note, actor):
    db.execute("INSERT INTO order_events (order_id,ts,status,note,actor) VALUES (?,?,?,?,?)",
               (oid, now_iso(), status, note, actor))
    db.execute("UPDATE orders SET updated_at=? WHERE id=?", (now_iso(), oid))


def _recompute(db, oid):
    o = _order(db, oid)
    subtotal = db.execute("SELECT COALESCE(SUM(qty*unit_price),0) FROM order_items WHERE order_id=?",
                          (oid,)).fetchone()[0]
    sub, shp, tax, tot = totals(subtotal, o["ship_state"], o["shipping_method"])
    db.execute("UPDATE orders SET subtotal=?, shipping=?, tax=?, total=? WHERE id=?", (sub, shp, tax, tot, oid))


def _full(db, oid):
    o = _order(db, oid)
    o["items"] = rows(db.execute("SELECT * FROM order_items WHERE order_id=? ORDER BY id", (oid,)))
    return o


@app.get("/cancel-reasons", tags=["reference"])
def cancel_reasons():
    return CANCEL_REASONS


@app.get("/orders/{oid}/eligibility", tags=["orders"])
def eligibility(oid: str):
    """What can be changed on this order right now, and why not."""
    with connect() as db:
        o = _order(db, oid)
        st = o["status"]
        cancellable = cancellable_for(o)
        def reason(ok, allowed):
            return None if ok else f"Not allowed when status is {st} (allowed: {', '.join(sorted(allowed))})."
        return {
            "order_id": o["id"], "status": st, "customer_tier": _tier(o["customer_id"]),
            "can_cancel": st in cancellable, "cancel_reason": reason(st in cancellable, cancellable),
            "can_change_address": st in READDRESSABLE,
            "change_address_reason": reason(st in READDRESSABLE, READDRESSABLE),
            "can_modify_items": st in EDITABLE_ITEMS,
            "modify_items_reason": reason(st in EDITABLE_ITEMS, EDITABLE_ITEMS),
        }


@app.post("/orders/{oid}/cancel", tags=["orders"])
def cancel(oid: str, body: CancelIn):
    if body.reason not in CANCEL_REASONS:
        raise HTTPException(422, f"reason must be one of {CANCEL_REASONS}")
    with connect() as db:
        o = _order(db, oid)
        if o["status"] not in cancellable_for(o):
            raise HTTPException(409, f"Order {o['id']} is {o['status']} and can no longer be cancelled.")
        db.execute("UPDATE orders SET status='CANCELLED', cancel_reason=? WHERE id=?", (body.reason, o["id"]))
        _event(db, o["id"], "CANCELLED", f"Cancelled: {body.reason}" + (f" ({body.note})" if body.note else ""),
               body.actor)
        return _full(db, o["id"])


@app.put("/orders/{oid}/shipping-address", tags=["orders"])
def change_ship_to(oid: str, body: ShipToIn):
    with connect() as db:
        o = _order(db, oid)
        if o["status"] not in READDRESSABLE:
            raise HTTPException(409, f"Order {o['id']} is {o['status']}; the shipping address can no longer be changed.")
    try:
        r = httpx.post(f"{ADDRESS_SVC}/addresses/validate", timeout=5, json=body.model_dump(
            include={"line1", "line2", "city", "state", "zip"}))
        r.raise_for_status()
        v = r.json()
    except httpx.HTTPError as e:
        raise HTTPException(503, f"Address service unavailable: {e}")
    if v["status"] != "VALID":
        raise HTTPException(422, {"error": "ADDRESS_NOT_VALID", "validation": v})
    if v["po_box"]:
        raise HTTPException(422, {"error": "PO_BOX_NOT_ALLOWED",
                                  "message": "Orders cannot ship to a PO Box.", "validation": v})
    s = v["standardized"]
    with connect() as db:
        o = _order(db, oid)
        db.execute("UPDATE orders SET ship_name=COALESCE(?,ship_name), ship_line1=?, ship_line2=?, ship_city=?,"
                   " ship_state=?, ship_zip=? WHERE id=?",
                   (body.ship_name, s["line1"], s["line2"], s["city"], s["state"], s["zip"], o["id"]))
        _recompute(db, o["id"])
        _event(db, o["id"], o["status"],
               f"Ship-to changed to {s['line1']} {s['line2']}, {s['city']}, {s['state']} {s['zip']}".replace("  ", " "),
               body.actor)
        return _full(db, o["id"])


@app.patch("/orders/{oid}/items/{item_id}", tags=["orders"])
def change_qty(oid: str, item_id: int, body: QtyIn):
    with connect() as db:
        o = _order(db, oid)
        if o["status"] not in EDITABLE_ITEMS:
            raise HTTPException(409, f"Order {o['id']} is {o['status']}; items can only be changed while PLACED.")
        item = row(db.execute("SELECT * FROM order_items WHERE id=? AND order_id=?", (item_id, o["id"])))
        if not item:
            raise HTTPException(404, f"Item {item_id} not on order {o['id']}")
        if body.qty == 0:
            n = db.execute("SELECT COUNT(*) FROM order_items WHERE order_id=?", (o["id"],)).fetchone()[0]
            if n <= 1:
                raise HTTPException(409, "Cannot remove the only item on the order. Cancel the order instead.")
            db.execute("DELETE FROM order_items WHERE id=?", (item_id,))
            note = f"Removed {item['name']}"
        else:
            db.execute("UPDATE order_items SET qty=? WHERE id=?", (body.qty, item_id))
            note = f"{item['name']}: qty {item['qty']} -> {body.qty}"
        _recompute(db, o["id"])
        _event(db, o["id"], o["status"], note, body.actor)
        return _full(db, o["id"])
