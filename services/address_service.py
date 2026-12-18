"""Address Service (port 8001): customer profiles, saved addresses, and address validation."""
from fastapi import HTTPException
from pydantic import BaseModel, Field

from services import address_validation
from services.common.app import create_app
from services.common.db import connect, now_iso, row, rows

app = create_app("Address Service", "Customer profiles, saved addresses and USPS-style address validation.")


class AddressIn(BaseModel):
    line1: str = Field(..., examples=["14 Lakeview Drive"])
    line2: str | None = Field(None, examples=["Apt 2"])
    city: str = Field(..., examples=["Stanhope"])
    state: str = Field(..., examples=["NJ"])
    zip: str = Field(..., examples=["07874"])


class SavedAddressIn(AddressIn):
    label: str = Field("Home", examples=["Home"])
    make_default: bool = False


def _customer_or_404(db, cid: str) -> dict:
    c = row(db.execute("SELECT * FROM customers WHERE id=?", (cid,)))
    if not c:
        raise HTTPException(404, f"Customer {cid} not found")
    return c


def _require_valid(addr: AddressIn) -> dict:
    """Write endpoints only accept an address that validates as-is (status VALID).
    CORRECTED means the customer must confirm the correction and resubmit it."""
    result = address_validation.validate(addr.model_dump())
    if result["status"] != "VALID":
        raise HTTPException(422, {"error": "ADDRESS_NOT_VALID", "validation": result})
    return result["standardized"]


@app.get("/customers", tags=["customers"])
def list_customers():
    with connect() as db:
        return rows(db.execute("SELECT * FROM customers ORDER BY id"))


@app.get("/customers/{cid}", tags=["customers"])
def get_customer(cid: str):
    with connect() as db:
        c = _customer_or_404(db, cid)
        c["addresses"] = rows(db.execute(
            "SELECT * FROM addresses WHERE customer_id=? ORDER BY is_default DESC, id", (cid,)))
        return c


@app.get("/customer-lookup", tags=["customers"])
def find_customer(email: str | None = None, phone: str | None = None):
    """Look up a customer by email or phone (used to identify a caller)."""
    if not email and not phone:
        raise HTTPException(400, "Provide email or phone")
    with connect() as db:
        if email:
            c = row(db.execute("SELECT * FROM customers WHERE lower(email)=lower(?)", (email.strip(),)))
        else:
            digits = "".join(ch for ch in phone if ch.isdigit())[-10:]
            c = next((x for x in rows(db.execute("SELECT * FROM customers"))
                      if "".join(ch for ch in x["phone"] if ch.isdigit()) == digits), None)
        if not c:
            raise HTTPException(404, "No matching customer")
        return c


@app.get("/customers/{cid}/addresses", tags=["addresses"])
def list_addresses(cid: str):
    with connect() as db:
        _customer_or_404(db, cid)
        return rows(db.execute(
            "SELECT * FROM addresses WHERE customer_id=? ORDER BY is_default DESC, id", (cid,)))


@app.post("/addresses/validate", tags=["validation"])
def validate_address(addr: AddressIn):
    """Validate and standardize an address. Read-only; never changes data.

    status: VALID | CORRECTED (use the candidate after the customer confirms) |
    NEEDS_UNIT (multi-unit building, apartment/suite required) | INVALID
    """
    return address_validation.validate(addr.model_dump())


@app.post("/customers/{cid}/addresses", status_code=201, tags=["addresses"])
def add_address(cid: str, body: SavedAddressIn):
    std = _require_valid(body)
    with connect() as db:
        _customer_or_404(db, cid)
        has_any = db.execute("SELECT COUNT(*) FROM addresses WHERE customer_id=?", (cid,)).fetchone()[0]
        make_default = body.make_default or has_any == 0
        if make_default:
            db.execute("UPDATE addresses SET is_default=0 WHERE customer_id=?", (cid,))
        cur = db.execute(
            "INSERT INTO addresses (customer_id,label,line1,line2,city,state,zip,is_default,updated_at)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            (cid, body.label, std["line1"], std["line2"], std["city"], std["state"], std["zip"],
             1 if make_default else 0, now_iso()))
        return row(db.execute("SELECT * FROM addresses WHERE id=?", (cur.lastrowid,)))


@app.put("/customers/{cid}/addresses/{aid}", tags=["addresses"])
def update_address(cid: str, aid: int, body: SavedAddressIn):
    std = _require_valid(body)
    with connect() as db:
        _customer_or_404(db, cid)
        if not row(db.execute("SELECT id FROM addresses WHERE id=? AND customer_id=?", (aid, cid))):
            raise HTTPException(404, f"Address {aid} not found for {cid}")
        if body.make_default:
            db.execute("UPDATE addresses SET is_default=0 WHERE customer_id=?", (cid,))
        db.execute(
            "UPDATE addresses SET label=?,line1=?,line2=?,city=?,state=?,zip=?,updated_at=?"
            + (",is_default=1" if body.make_default else "") + " WHERE id=?",
            (body.label, std["line1"], std["line2"], std["city"], std["state"], std["zip"], now_iso(), aid))
        return row(db.execute("SELECT * FROM addresses WHERE id=?", (aid,)))


@app.post("/customers/{cid}/addresses/{aid}/default", tags=["addresses"])
def set_default(cid: str, aid: int):
    with connect() as db:
        if not row(db.execute("SELECT id FROM addresses WHERE id=? AND customer_id=?", (aid, cid))):
            raise HTTPException(404, f"Address {aid} not found for {cid}")
        db.execute("UPDATE addresses SET is_default=0 WHERE customer_id=?", (cid,))
        db.execute("UPDATE addresses SET is_default=1, updated_at=? WHERE id=?", (now_iso(), aid))
        return row(db.execute("SELECT * FROM addresses WHERE id=?", (aid,)))


@app.delete("/customers/{cid}/addresses/{aid}", tags=["addresses"])
def delete_address(cid: str, aid: int):
    with connect() as db:
        a = row(db.execute("SELECT * FROM addresses WHERE id=? AND customer_id=?", (aid, cid)))
        if not a:
            raise HTTPException(404, f"Address {aid} not found for {cid}")
        if a["is_default"]:
            raise HTTPException(409, "Cannot delete the default address. Set another address as default first.")
        db.execute("DELETE FROM addresses WHERE id=?", (aid,))
        return {"deleted": aid}
