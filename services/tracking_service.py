"""Tracking Service (port 8003): carrier shipments and scan events."""
from fastapi import HTTPException

from services.common.app import create_app
from services.common.db import connect, row, rows

app = create_app("Tracking Service", "Carrier shipments and tracking scan events.")

CARRIER_URLS = {
    "UPS": "https://www.ups.com/track?tracknum={tn}",
    "FedEx": "https://www.fedex.com/fedextrack/?trknbr={tn}",
}


def _with_events(db, s: dict) -> dict:
    s["events"] = rows(db.execute(
        "SELECT ts, location, code, description FROM tracking_events WHERE shipment_id=? ORDER BY ts DESC",
        (s["id"],)))
    s["carrier_url"] = CARRIER_URLS.get(s["carrier"], "").format(tn=s["tracking_number"])
    return s


@app.get("/orders/{oid}/shipments", tags=["tracking"])
def order_shipments(oid: str):
    """All shipments for an order. Empty list = not shipped yet."""
    with connect() as db:
        if not row(db.execute("SELECT id FROM orders WHERE id=?", (oid.upper(),))):
            raise HTTPException(404, f"Order {oid} not found")
        return [_with_events(db, s) for s in
                rows(db.execute("SELECT * FROM shipments WHERE order_id=?", (oid.upper(),)))]


@app.get("/tracking/{tracking_number}", tags=["tracking"])
def track(tracking_number: str):
    with connect() as db:
        s = row(db.execute("SELECT * FROM shipments WHERE tracking_number=?", (tracking_number.strip(),)))
        if not s:
            raise HTTPException(404, f"Tracking number {tracking_number} not found")
        return _with_events(db, s)
