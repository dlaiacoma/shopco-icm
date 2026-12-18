// Thin typed client for the four Python services (proxied by Vite under /svc/*).

export interface Customer {
  id: string; first_name: string; last_name: string; email: string; phone: string;
  member_since: string; tier: string; addresses?: Address[];
}
export interface Address {
  id: number; customer_id: string; label: string; line1: string; line2: string;
  city: string; state: string; zip: string; is_default: number; updated_at: string;
}
export interface AddressInput { line1: string; line2?: string; city: string; state: string; zip: string }
export interface Validation {
  status: "VALID" | "CORRECTED" | "NEEDS_UNIT" | "INVALID";
  deliverable: boolean; standardized: AddressInput | null; candidates: AddressInput[];
  messages: string[]; po_box: boolean;
}
export interface OrderSummary {
  id: string; placed_at: string; status: string; total: number; shipping_method: string;
  updated_at: string; item_count: number; items?: string[];
}
export interface OrderItem { id: number; sku: string; name: string; qty: number; unit_price: number }
export interface Order {
  id: string; customer_id: string; placed_at: string; status: string; status_description?: string;
  ship_name: string; ship_line1: string; ship_line2: string; ship_city: string; ship_state: string;
  ship_zip: string; shipping_method: string; subtotal: number; shipping: number; tax: number;
  total: number; updated_at: string; cancel_reason: string | null; items: OrderItem[];
}
export interface OrderEvent { ts: string; status: string; note: string; actor: string }
export interface TrackingEvent { ts: string; location: string; code: string; description: string }
export interface Shipment {
  id: string; order_id: string; carrier: string; tracking_number: string; service: string;
  status: string; shipped_at: string; est_delivery: string; delivered_at: string | null;
  carrier_url: string; events: TrackingEvent[];
}
export interface Eligibility {
  order_id: string; status: string;
  can_cancel: boolean; cancel_reason: string | null;
  can_change_address: boolean; change_address_reason: string | null;
  can_modify_items: boolean; modify_items_reason: string | null;
}

export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(typeof detail === "string" ? detail : (detail as { message?: string; error?: string })?.message
      ?? (detail as { error?: string })?.error ?? `HTTP ${status}`);
  }
}

async function call<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/svc/${base}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, body?.detail ?? body);
  return body as T;
}
const json = (method: string, data: unknown): RequestInit => ({ method, body: JSON.stringify(data) });

export const ACTOR = "csr-portal";

export const api = {
  // Address Service
  customers: () => call<Customer[]>("address", "/customers"),
  customer: (cid: string) => call<Customer>("address", `/customers/${cid}`),
  addresses: (cid: string) => call<Address[]>("address", `/customers/${cid}/addresses`),
  validate: (a: AddressInput) => call<Validation>("address", "/addresses/validate", json("POST", a)),
  addAddress: (cid: string, a: AddressInput & { label: string; make_default: boolean }) =>
    call<Address>("address", `/customers/${cid}/addresses`, json("POST", a)),
  updateAddress: (cid: string, aid: number, a: AddressInput & { label: string; make_default: boolean }) =>
    call<Address>("address", `/customers/${cid}/addresses/${aid}`, json("PUT", a)),
  setDefault: (cid: string, aid: number) =>
    call<Address>("address", `/customers/${cid}/addresses/${aid}/default`, { method: "POST" }),
  deleteAddress: (cid: string, aid: number) =>
    call<{ deleted: number }>("address", `/customers/${cid}/addresses/${aid}`, { method: "DELETE" }),

  // Order Status Service
  orders: (cid: string) => call<OrderSummary[]>("status", `/customers/${cid}/orders`),
  order: (oid: string) => call<Order>("status", `/orders/${oid}`),
  history: (oid: string) => call<OrderEvent[]>("status", `/orders/${oid}/history`),

  // Tracking Service
  shipments: (oid: string) => call<Shipment[]>("tracking", `/orders/${oid}/shipments`),
  track: (tn: string) => call<Shipment>("tracking", `/tracking/${encodeURIComponent(tn)}`),

  // Order Management Service
  eligibility: (oid: string) => call<Eligibility>("orders", `/orders/${oid}/eligibility`),
  cancelReasons: () => call<string[]>("orders", "/cancel-reasons"),
  cancel: (oid: string, reason: string, actor = ACTOR) =>
    call<Order>("orders", `/orders/${oid}/cancel`, json("POST", { reason, actor })),
  changeShipTo: (oid: string, a: AddressInput, actor = ACTOR) =>
    call<Order>("orders", `/orders/${oid}/shipping-address`, json("PUT", { ...a, actor })),
  changeQty: (oid: string, itemId: number, qty: number, actor = ACTOR) =>
    call<Order>("orders", `/orders/${oid}/items/${itemId}`, json("PATCH", { qty, actor })),
};

export const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
export const when = (iso: string) => new Date(iso).toLocaleString("en-US",
  { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const fmtAddr = (a: { line1: string; line2?: string; city: string; state: string; zip: string }) =>
  `${a.line1}${a.line2 ? ", " + a.line2 : ""}, ${a.city}, ${a.state} ${a.zip}`;
