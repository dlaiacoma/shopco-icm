"""Create and seed data/shop.db. Dates are relative to 'now' so ETAs and histories always look current.

Run:  python -m services.seed
"""
import random
from datetime import datetime, timedelta, timezone

from services.common.db import DB_PATH, connect

SCHEMA = """
DROP TABLE IF EXISTS tracking_events; DROP TABLE IF EXISTS shipments;
DROP TABLE IF EXISTS order_events; DROP TABLE IF EXISTS order_items; DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS products; DROP TABLE IF EXISTS addresses; DROP TABLE IF EXISTS customers;

-- address-service
CREATE TABLE customers (
  id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT, phone TEXT,
  member_since TEXT, tier TEXT
);
CREATE TABLE addresses (
  id INTEGER PRIMARY KEY AUTOINCREMENT, customer_id TEXT REFERENCES customers(id),
  label TEXT, line1 TEXT, line2 TEXT, city TEXT, state TEXT, zip TEXT,
  is_default INTEGER DEFAULT 0, updated_at TEXT
);
-- order-status / order-management
CREATE TABLE products (sku TEXT PRIMARY KEY, name TEXT, price REAL, category TEXT);
CREATE TABLE orders (
  id TEXT PRIMARY KEY, customer_id TEXT, placed_at TEXT, status TEXT,
  ship_name TEXT, ship_line1 TEXT, ship_line2 TEXT, ship_city TEXT, ship_state TEXT, ship_zip TEXT,
  shipping_method TEXT, subtotal REAL, shipping REAL, tax REAL, total REAL, updated_at TEXT,
  cancel_reason TEXT
);
CREATE TABLE order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT REFERENCES orders(id),
  sku TEXT, name TEXT, qty INTEGER, unit_price REAL
);
CREATE TABLE order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT, ts TEXT, status TEXT, note TEXT, actor TEXT
);
-- tracking-service
CREATE TABLE shipments (
  id TEXT PRIMARY KEY, order_id TEXT, carrier TEXT, tracking_number TEXT UNIQUE, service TEXT,
  status TEXT, shipped_at TEXT, est_delivery TEXT, delivered_at TEXT
);
CREATE TABLE tracking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, shipment_id TEXT, ts TEXT, location TEXT, code TEXT, description TEXT
);
"""

CUSTOMERS = [
    ("C-1001", "Maria", "Alvarez", "maria.alvarez@example.com", "973-555-0142", "2021-03-14", "Gold"),
    ("C-1002", "James", "Okafor", "j.okafor@example.com", "201-555-0178", "2023-08-02", "Standard"),
    ("C-1003", "Priya", "Raman", "priya.raman@example.com", "609-555-0119", "2020-11-21", "Gold"),
    ("C-1004", "Tom", "Brennan", "tbrennan@example.com", "908-555-0163", "2024-01-09", "Standard"),
    ("C-1005", "Lena", "Kowalski", "lena.k@example.com", "215-555-0107", "2022-06-30", "Silver"),
    ("C-1006", "Marcus", "Hill", "marcus.hill@example.com", "617-555-0191", "2025-02-17", "Standard"),
]

ADDRESSES = [
    ("C-1001", "Home", "14 LAKEVIEW DR", "", "STANHOPE", "NJ", "07874", 1),
    ("C-1001", "Work", "200 SOUTH ST", "STE 300", "MORRISTOWN", "NJ", "07960", 0),
    ("C-1002", "Home", "221 RIVER ST", "APT 5C", "HOBOKEN", "NJ", "07030", 1),
    ("C-1003", "Home", "41 NASSAU ST", "", "PRINCETON", "NJ", "08540", 1),
    ("C-1003", "Parents", "9 ELM CT", "", "RIDGEWOOD", "NJ", "07450", 0),
    ("C-1004", "Home", "77 MAIN ST", "", "HACKETTSTOWN", "NJ", "07840", 1),
    ("C-1005", "Home", "1500 MARKET ST", "APT 1204", "PHILADELPHIA", "PA", "19103", 1),
    ("C-1006", "Home", "88 BROAD ST", "UNIT 7", "BOSTON", "MA", "02108", 1),
]

PRODUCTS = [
    ("TRL-SHOE-10", "Ridgeline Trail Running Shoe, Size 10", 129.00, "Footwear"),
    ("TRL-SHOE-8W", "Ridgeline Trail Running Shoe, Women's 8", 129.00, "Footwear"),
    ("PCK-DAY-22", "Summit 22L Daypack, Slate", 89.50, "Bags"),
    ("BTL-INS-32", "Insulated Bottle 32oz, Moss", 34.99, "Accessories"),
    ("JKT-RAIN-M", "Stormline Rain Jacket, Men's M", 159.00, "Apparel"),
    ("JKT-RAIN-S", "Stormline Rain Jacket, Women's S", 159.00, "Apparel"),
    ("SCK-MER-3P", "Merino Hiking Socks, 3-Pack", 27.00, "Apparel"),
    ("LMP-HEAD-400", "Headlamp 400 Lumen, Rechargeable", 44.95, "Gear"),
    ("STV-CMP-01", "Compact Camp Stove", 64.00, "Gear"),
    ("MAT-SLP-R", "Ultralight Sleeping Pad, Regular", 119.00, "Gear"),
    ("TNT-2P-GRN", "Ridgeback 2-Person Tent, Green", 289.00, "Gear"),
    ("HAT-SUN-L", "Wide Brim Sun Hat, L/XL", 32.00, "Apparel"),
]

# order_id, customer, days_ago_placed, final_status, [(sku, qty)], method
ORDERS = [
    ("SO-240311", "C-1001", 0.2, "PLACED", [("PCK-DAY-22", 1), ("BTL-INS-32", 2)], "Standard"),
    ("SO-240288", "C-1001", 2, "PROCESSING", [("JKT-RAIN-M", 1)], "Standard"),
    ("SO-240190", "C-1001", 6, "SHIPPED", [("TRL-SHOE-10", 1), ("SCK-MER-3P", 1)], "Standard"),
    ("SO-239877", "C-1001", 21, "DELIVERED", [("LMP-HEAD-400", 1)], "Standard"),
    ("SO-240301", "C-1002", 0.5, "PLACED", [("TNT-2P-GRN", 1), ("MAT-SLP-R", 2)], "Expedited"),
    ("SO-240155", "C-1002", 4, "OUT_FOR_DELIVERY", [("STV-CMP-01", 1)], "Expedited"),
    ("SO-239990", "C-1002", 14, "CANCELLED", [("HAT-SUN-L", 1)], "Standard"),
    ("SO-240270", "C-1003", 1.5, "PACKED", [("JKT-RAIN-S", 1), ("HAT-SUN-L", 1)], "Standard"),
    ("SO-240102", "C-1003", 9, "DELIVERED", [("TRL-SHOE-8W", 1)], "Standard"),
    ("SO-240205", "C-1003", 5, "SHIPPED_EXCEPTION", [("MAT-SLP-R", 1), ("BTL-INS-32", 1)], "Standard"),
    ("SO-240295", "C-1004", 1, "PROCESSING", [("SCK-MER-3P", 2), ("LMP-HEAD-400", 1)], "Standard"),
    ("SO-240120", "C-1004", 8, "SHIPPED", [("PCK-DAY-22", 1)], "Standard"),
    ("SO-240298", "C-1004", 1.2, "PACKED", [("HAT-SUN-L", 1)], "Standard"),  # CR-0006: a Standard member's PACKED order
    ("SO-240309", "C-1005", 0.3, "PLACED", [("TRL-SHOE-8W", 1)], "Standard"),
    ("SO-240066", "C-1005", 12, "DELIVERED", [("TNT-2P-GRN", 1)], "Standard"),
    ("SO-240280", "C-1006", 1.8, "PROCESSING", [("STV-CMP-01", 1), ("BTL-INS-32", 1)], "Expedited"),
    ("SO-240160", "C-1006", 7, "SHIPPED", [("JKT-RAIN-M", 1), ("HAT-SUN-L", 1)], "Standard"),
]

STATE_TAX = {"NJ": 0.06625, "NY": 0.08875, "PA": 0.06, "MA": 0.0625, "CT": 0.0635}
FREE_SHIP_THRESHOLD = 75.00


def ship_cost(subtotal: float, method: str) -> float:
    if method == "Expedited":
        return 19.95
    return 0.0 if subtotal >= FREE_SHIP_THRESHOLD else 6.95


def totals(subtotal: float, state: str, method: str):
    shipping = ship_cost(subtotal, method)
    tax = round(subtotal * STATE_TAX.get(state, 0.05), 2)
    return round(subtotal, 2), shipping, tax, round(subtotal + shipping + tax, 2)


HUBS = {
    "NJ": ["Edison, NJ", "Secaucus, NJ"], "PA": ["Philadelphia, PA"], "MA": ["Worcester, MA"],
}


def iso(dt: datetime) -> str:
    return dt.replace(microsecond=0).isoformat()


def seed():
    rnd = random.Random(42)
    now = datetime.now(timezone.utc)
    prices = {p[0]: (p[1], p[2]) for p in PRODUCTS}
    with connect() as db:
        db.executescript(SCHEMA)
        db.executemany("INSERT INTO customers VALUES (?,?,?,?,?,?,?)", CUSTOMERS)
        for a in ADDRESSES:
            db.execute(
                "INSERT INTO addresses (customer_id,label,line1,line2,city,state,zip,is_default,updated_at)"
                " VALUES (?,?,?,?,?,?,?,?,?)", (*a, iso(now - timedelta(days=200))))
        db.executemany("INSERT INTO products VALUES (?,?,?,?)", PRODUCTS)

        for oid, cid, days, final, items, method in ORDERS:
            cust = next(c for c in CUSTOMERS if c[0] == cid)
            addr = next(a for a in ADDRESSES if a[0] == cid and a[7] == 1)
            placed = now - timedelta(days=days, minutes=rnd.randint(0, 300))
            subtotal = sum(prices[s][1] * q for s, q in items)
            sub, shp, tax, tot = totals(subtotal, addr[5], method)
            status = "SHIPPED" if final == "SHIPPED_EXCEPTION" else final
            db.execute(
                "INSERT INTO orders VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (oid, cid, iso(placed), status, f"{cust[1]} {cust[2]}", addr[2], addr[3], addr[4],
                 addr[5], addr[6], method, sub, shp, tax, tot, iso(placed),
                 "Customer no longer needed item" if final == "CANCELLED" else None))
            for s, q in items:
                db.execute("INSERT INTO order_items (order_id,sku,name,qty,unit_price) VALUES (?,?,?,?,?)",
                           (oid, s, prices[s][0], q, prices[s][1]))

            # status history
            flow = ["PLACED", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"]
            if final == "CANCELLED":
                steps = ["PLACED", "PROCESSING", "CANCELLED"]
            else:
                steps = flow[: flow.index(status) + 1]
            t = placed
            notes = {
                "PLACED": "Order received", "PROCESSING": "Payment authorized; sent to warehouse",
                "PACKED": "Packed at Allentown, PA fulfillment center", "SHIPPED": "Handed to carrier",
                "OUT_FOR_DELIVERY": "Out for delivery", "DELIVERED": "Delivered",
                "CANCELLED": "Cancelled at customer request",
            }
            step_gap = max(days / max(len(steps), 1), 0.05)
            for st in steps:
                db.execute("INSERT INTO order_events (order_id,ts,status,note,actor) VALUES (?,?,?,?,?)",
                           (oid, iso(t), st, notes[st], "system" if st != "CANCELLED" else "agent:jdoe"))
                last_t = t
                t = t + timedelta(days=step_gap * rnd.uniform(0.6, 0.9))
            db.execute("UPDATE orders SET updated_at=? WHERE id=?", (iso(last_t), oid))

            # shipments
            if status in ("SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"):
                carrier = rnd.choice(["UPS", "FedEx"]) if method == "Standard" else "UPS"
                tn = ("1Z" + "".join(rnd.choice("0123456789ABCDEFGHJKLMNPRSTUVWXYZ") for _ in range(16))
                      if carrier == "UPS" else "".join(rnd.choice("0123456789") for _ in range(12)))
                shipped_at = placed + timedelta(days=days * 0.45)
                transit = 2 if method == "Expedited" else 5
                eta = shipped_at + timedelta(days=transit)
                exception = final == "SHIPPED_EXCEPTION"
                if exception:
                    eta = eta + timedelta(days=2)
                delivered = status == "DELIVERED"
                sstatus = {"SHIPPED": "IN_TRANSIT", "OUT_FOR_DELIVERY": "OUT_FOR_DELIVERY",
                           "DELIVERED": "DELIVERED"}[status]
                if exception:
                    sstatus = "EXCEPTION"
                delivered_at = shipped_at + timedelta(days=transit - 0.6) if delivered else None
                sid = f"SH-{oid[3:]}"
                db.execute("INSERT INTO shipments VALUES (?,?,?,?,?,?,?,?,?)",
                           (sid, oid, carrier, tn, "Ground" if method == "Standard" else "2nd Day Air",
                            sstatus, iso(shipped_at), eta.date().isoformat(),
                            iso(delivered_at) if delivered_at else None))
                dest = f"{addr[4].title()}, {addr[5]}"
                hub = rnd.choice(HUBS.get(addr[5], ["Edison, NJ"]))
                ev = [
                    (shipped_at, "Allentown, PA", "LABEL", "Shipping label created"),
                    (shipped_at + timedelta(hours=5), "Allentown, PA", "PICKUP", "Picked up by carrier"),
                    (shipped_at + timedelta(hours=20), hub, "ARRIVED", "Arrived at facility"),
                    (shipped_at + timedelta(hours=26), hub, "DEPARTED", "Departed facility"),
                ]
                if exception:
                    ev.append((shipped_at + timedelta(hours=40), hub, "EXCEPTION",
                               "Weather delay. Delivery date updated."))
                if status in ("OUT_FOR_DELIVERY", "DELIVERED"):
                    ofd = (delivered_at - timedelta(hours=6)) if delivered else now - timedelta(hours=3)
                    ev.append((ofd, dest, "OUT_FOR_DELIVERY", "Out for delivery"))
                if delivered:
                    ev.append((delivered_at, dest, "DELIVERED", "Delivered, front door"))
                for ts, loc, code, desc in ev:
                    if ts <= now:
                        db.execute("INSERT INTO tracking_events (shipment_id,ts,location,code,description)"
                                   " VALUES (?,?,?,?,?)", (sid, iso(ts), loc, code, desc))
    print(f"Seeded {DB_PATH}")


if __name__ == "__main__":
    seed()
