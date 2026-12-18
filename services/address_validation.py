"""Mock USPS-style address validation.

Not a real CASS engine — a small ZIP reference table plus the rules a real one
would apply, so the behavior (standardize, correct, demand a unit, reject) feels real.
"""
import re

# ZIP -> (city, state). Small reference set; unknown ZIPs cannot be verified.
ZIP_TABLE: dict[str, tuple[str, str]] = {
    "07874": ("STANHOPE", "NJ"), "07860": ("NEWTON", "NJ"), "07960": ("MORRISTOWN", "NJ"),
    "07801": ("DOVER", "NJ"), "07866": ("ROCKAWAY", "NJ"), "07840": ("HACKETTSTOWN", "NJ"),
    "07030": ("HOBOKEN", "NJ"), "07302": ("JERSEY CITY", "NJ"), "08540": ("PRINCETON", "NJ"),
    "08901": ("NEW BRUNSWICK", "NJ"), "07102": ("NEWARK", "NJ"), "07450": ("RIDGEWOOD", "NJ"),
    "10001": ("NEW YORK", "NY"), "10027": ("NEW YORK", "NY"), "11201": ("BROOKLYN", "NY"),
    "12207": ("ALBANY", "NY"), "19103": ("PHILADELPHIA", "PA"), "18018": ("BETHLEHEM", "PA"),
    "15222": ("PITTSBURGH", "PA"), "06103": ("HARTFORD", "CT"), "06510": ("NEW HAVEN", "CT"),
    "02108": ("BOSTON", "MA"), "02139": ("CAMBRIDGE", "MA"), "20001": ("WASHINGTON", "DC"),
    "21201": ("BALTIMORE", "MD"), "27601": ("RALEIGH", "NC"), "30303": ("ATLANTA", "GA"),
    "33101": ("MIAMI", "FL"), "60601": ("CHICAGO", "IL"), "78701": ("AUSTIN", "TX"),
    "80202": ("DENVER", "CO"), "94105": ("SAN FRANCISCO", "CA"), "98101": ("SEATTLE", "WA"),
}

VALID_STATES = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
    "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM",
    "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA",
    "WV", "WI", "WY",
}

# Multi-unit buildings: a delivery here needs an apartment/suite number.
MULTI_UNIT = {
    ("221 RIVER ST", "07030"), ("1 GROVE ST", "07302"), ("500 W 22ND ST", "10001"),
    ("1500 MARKET ST", "19103"), ("88 BROAD ST", "02108"), ("100 MAIN ST", "07874"),
}

SUFFIXES = {
    "STREET": "ST", "AVENUE": "AVE", "ROAD": "RD", "DRIVE": "DR", "LANE": "LN", "BOULEVARD": "BLVD",
    "COURT": "CT", "PLACE": "PL", "TERRACE": "TER", "CIRCLE": "CIR", "PARKWAY": "PKWY",
    "HIGHWAY": "HWY", "TURNPIKE": "TPKE", "WAY": "WAY", "TRAIL": "TRL", "SQUARE": "SQ",
}
DIRECTIONALS = {"NORTH": "N", "SOUTH": "S", "EAST": "E", "WEST": "W",
                "NORTHEAST": "NE", "NORTHWEST": "NW", "SOUTHEAST": "SE", "SOUTHWEST": "SW"}
UNITS = {"APARTMENT": "APT", "APT.": "APT", "SUITE": "STE", "STE.": "STE", "UNIT": "UNIT",
         "FLOOR": "FL", "#": "#", "BUILDING": "BLDG", "ROOM": "RM"}

PO_BOX_RE = re.compile(r"^\s*(P\.?\s*O\.?\s*BOX|POST OFFICE BOX|POB)\b", re.I)


def _std_words(text: str, table: dict[str, str]) -> str:
    out = []
    for w in text.replace(",", " ").split():
        u = w.upper().rstrip(".")
        out.append(table.get(u, table.get(w.upper(), u)))
    return " ".join(out)


def standardize_line1(line1: str) -> str:
    toks = [w.upper().rstrip(".") for w in line1.replace(",", " ").split()]
    n = len(toks)
    out = []
    for i, t in enumerate(toks):
        nxt = toks[i + 1] if i + 1 < n else None
        if t in DIRECTIONALS and ((i == 1 and n - i - 1 >= 2) or (i == n - 1 and i >= 3)):
            out.append(DIRECTIONALS[t])  # pre/post-directional, not the street name ("SOUTH ST")
        elif t in SUFFIXES and i >= 2 and (nxt is None or nxt in DIRECTIONALS):
            out.append(SUFFIXES[t])  # street suffix in final position
        else:
            out.append(t)
    s = " ".join(out)
    if PO_BOX_RE.match(s):
        num = re.sub(PO_BOX_RE, "", s).strip()
        s = f"PO BOX {num}".strip()
    return s


def standardize_line2(line2: str | None) -> str:
    if not line2 or not line2.strip():
        return ""
    s = _std_words(line2, UNITS)
    if re.fullmatch(r"\d+[A-Z]?", s):  # bare "4B" -> "APT 4B"
        s = f"APT {s}"
    return s


def validate(addr: dict) -> dict:
    """Returns {status, deliverable, standardized, candidates, messages, po_box}.

    status: VALID | CORRECTED | NEEDS_UNIT | INVALID
    """
    messages: list[str] = []
    line1 = (addr.get("line1") or "").strip()
    city = (addr.get("city") or "").strip().upper()
    state = (addr.get("state") or "").strip().upper()
    zip_raw = (addr.get("zip") or "").strip()

    missing = [f for f, v in (("line1", line1), ("city", city), ("state", state), ("zip", zip_raw)) if not v]
    if missing:
        return _result("INVALID", None, [], [f"Missing required field(s): {', '.join(missing)}."], False)

    if not re.match(r"^\d", line1) and not PO_BOX_RE.match(line1):
        messages.append("Street address must start with a house or building number.")
        return _result("INVALID", None, [], messages, False)

    m = re.fullmatch(r"(\d{5})(?:-?(\d{4}))?", zip_raw)
    if not m:
        return _result("INVALID", None, [], ["ZIP code must be 5 digits or ZIP+4."], False)
    zip5, plus4 = m.group(1), m.group(2)

    if state not in VALID_STATES:
        return _result("INVALID", None, [], [f"'{state}' is not a valid US state code."], False)

    std = {
        "line1": standardize_line1(line1),
        "line2": standardize_line2(addr.get("line2")),
        "city": city,
        "state": state,
        "zip": f"{zip5}-{plus4}" if plus4 else zip5,
    }
    po_box = bool(PO_BOX_RE.match(std["line1"]))

    ref = ZIP_TABLE.get(zip5)
    if not ref:
        return _result("INVALID", std, [], [f"ZIP code {zip5} could not be verified."], po_box)

    status = "VALID"
    ref_city, ref_state = ref
    if ref_state != state:
        messages.append(f"ZIP {zip5} belongs to {ref_state}, not {state}.")
        corrected = {**std, "city": ref_city, "state": ref_state}
        return _result("CORRECTED", corrected, [corrected], messages, po_box)
    if ref_city != city:
        messages.append(f"City corrected from '{city}' to '{ref_city}' to match ZIP {zip5}.")
        std["city"] = ref_city
        status = "CORRECTED"

    if (std["line1"], zip5) in MULTI_UNIT and not std["line2"]:
        messages.append("This is a multi-unit building. An apartment or suite number is required.")
        return _result("NEEDS_UNIT", std, [], messages, po_box)

    if std["line1"] != line1.upper() or std["line2"] != (addr.get("line2") or "").strip().upper():
        messages.append("Address standardized to USPS format.")
    return _result(status, std, [std] if status == "CORRECTED" else [], messages, po_box)


def _result(status, std, candidates, messages, po_box):
    return {
        "status": status,
        "deliverable": status in ("VALID", "CORRECTED"),
        "standardized": std,
        "candidates": candidates,
        "messages": messages,
        "po_box": po_box,
    }
