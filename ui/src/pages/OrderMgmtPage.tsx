import { useEffect, useState } from "react";
import { Eligibility, Order, OrderSummary, api, money } from "../api";
import { AddressForm, ErrorBox, Status, useAsync } from "../components";
import { OrderDetail } from "./OrdersPage";

export default function OrderMgmtPage({ cid }: { cid: string }) {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [order, setOrder] = useState<Order | null>(null);
  const [elig, setElig] = useState<Eligibility | null>(null);
  const [reasons, setReasons] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"none" | "cancel" | "shipto">("none");
  const [done, setDone] = useState("");
  const { err, run } = useAsync();

  const loadList = () => run(async () => setOrders(await api.orders(cid)));
  useEffect(() => { setOrder(null); setElig(null); loadList(); }, [cid]); // eslint-disable-line
  useEffect(() => { api.cancelReasons().then(setReasons).catch(() => {}); }, []);

  const open = (oid: string) => run(async () => {
    const [o, e] = await Promise.all([api.order(oid), api.eligibility(oid)]);
    setOrder(o); setElig(e); setMode("none"); setDone("");
  });
  const after = async (msg: string) => { setDone(msg); await open(order!.id); await loadList(); };

  return (
    <section>
      <h2>Order Management <small>Order Management Service · SOP-400 / SOP-410</small></h2>
      <div className="row">
        <span className="muted">Select order:</span>
        {orders.map((o) => (
          <button key={o.id} className={order?.id === o.id ? "sel" : ""} onClick={() => open(o.id)}>
            {o.id} <Status s={o.status} />
          </button>
        ))}
      </div>
      <ErrorBox err={err} />
      {done && <div className="ok">{done}</div>}
      {order && elig && (<>
        <div className="panel elig">
          <b>Eligibility for {order.id}</b>
          <ul>
            <li className={elig.can_cancel ? "yes" : "no"}>Cancel order {elig.cancel_reason && `: ${elig.cancel_reason}`}</li>
            <li className={elig.can_change_address ? "yes" : "no"}>Change ship-to {elig.change_address_reason && `: ${elig.change_address_reason}`}</li>
            <li className={elig.can_modify_items ? "yes" : "no"}>Change quantities {elig.modify_items_reason && `: ${elig.modify_items_reason}`}</li>
          </ul>
          <div className="row">
            <button disabled={!elig.can_cancel} onClick={() => setMode("cancel")}>Cancel order…</button>
            <button disabled={!elig.can_change_address} onClick={() => setMode("shipto")}>Change ship-to…</button>
          </div>
        </div>

        {mode === "cancel" && (
          <div className="panel">
            <h3>Cancel {order.id} ({money(order.total)})</h3>
            <p>Read back the order and confirm with the customer. A cancellation is final (SOP-400 §4.3).</p>
            <select value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Select reason…</option>
              {reasons.map((r) => <option key={r}>{r}</option>)}
            </select>{" "}
            <button className="danger" disabled={!reason}
              onClick={() => run(async () => { await api.cancel(order.id, reason); await after(`${order.id} cancelled.`); })}>
              Confirm cancellation</button>{" "}
            <button onClick={() => setMode("none")}>Back</button>
          </div>
        )}

        {mode === "shipto" && (
          <div className="panel">
            <h3>New ship-to for {order.id}</h3>
            <AddressForm submitLabel="Update ship-to" onAccept={async (a) => {
              await api.changeShipTo(order.id, a); await after(`Ship-to updated on ${order.id}.`);
            }} />
            <button onClick={() => setMode("none")}>Back</button>
          </div>
        )}

        <div className="panel">
          <h3>Items {elig.can_modify_items ? "" : <small>(locked)</small>}</h3>
          <table>
            <thead><tr><th>Item</th><th>Price</th><th>Qty</th></tr></thead>
            <tbody>{order.items.map((i) => (
              <tr key={i.id}>
                <td>{i.name}</td><td>{money(i.unit_price)}</td>
                <td>
                  <select disabled={!elig.can_modify_items} value={i.qty}
                    onChange={(e) => run(async () => {
                      await api.changeQty(order.id, i.id, Number(e.target.value));
                      await after(`Quantity updated on ${order.id}.`);
                    })}>
                    {[0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n === 0 ? "Remove" : n}</option>)}
                  </select>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <OrderDetail order={order} />
      </>)}
    </section>
  );
}
