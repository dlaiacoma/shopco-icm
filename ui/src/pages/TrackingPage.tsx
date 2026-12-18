import { useEffect, useState } from "react";
import { OrderSummary, Shipment, api, when } from "../api";
import { ErrorBox, Status, useAsync } from "../components";

export function ShipmentCard({ s }: { s: Shipment }) {
  return (
    <div className="panel">
      <h3>{s.carrier} {s.service} <Status s={s.status} /></h3>
      <div className="cols">
        <div>
          <div><b>Order:</b> {s.order_id}</div>
          <div><b>Tracking #:</b> <a href={s.carrier_url} target="_blank" rel="noreferrer">{s.tracking_number}</a></div>
          <div><b>Shipped:</b> {when(s.shipped_at)}</div>
        </div>
        <div>
          <div><b>Estimated delivery:</b> {s.est_delivery}</div>
          {s.delivered_at && <div><b>Delivered:</b> {when(s.delivered_at)}</div>}
        </div>
      </div>
      <table>
        <thead><tr><th>When</th><th>Location</th><th>Scan</th></tr></thead>
        <tbody>{s.events.map((e, i) => (
          <tr key={i} className={e.code === "EXCEPTION" ? "warn" : ""}>
            <td>{when(e.ts)}</td><td>{e.location}</td><td>{e.description}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export default function TrackingPage({ cid }: { cid: string }) {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [q, setQ] = useState("");
  const [result, setResult] = useState<Shipment[] | null>(null);
  const [note, setNote] = useState("");
  const { err, run } = useAsync();

  useEffect(() => {
    setResult(null); setNote("");
    run(async () => setOrders((await api.orders(cid)).filter((o) =>
      ["SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED"].includes(o.status))));
  }, [cid]); // eslint-disable-line

  const lookup = (value: string) => run(async () => {
    setNote("");
    const v = value.trim().toUpperCase();
    const ships = v.startsWith("SO-") ? await api.shipments(v) : [await api.track(value.trim())];
    if (!ships.length) setNote(`${v} has not shipped yet. Check Order Status (SOP-300 §4.3).`);
    setResult(ships);
  });

  return (
    <section>
      <h2>Shipment Tracking <small>Tracking Service · SOP-300</small></h2>
      <div className="row">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order # (SO-…) or tracking #"
          onKeyDown={(e) => e.key === "Enter" && lookup(q)} />
        <button className="primary" onClick={() => lookup(q)}>Track</button>
        <span className="muted">Shipped orders for this customer:</span>
        {orders.map((o) => <button key={o.id} onClick={() => { setQ(o.id); lookup(o.id); }}>{o.id}</button>)}
      </div>
      <ErrorBox err={err} />
      {note && <div className="info">{note}</div>}
      {result?.map((s) => <ShipmentCard key={s.id} s={s} />)}
    </section>
  );
}
