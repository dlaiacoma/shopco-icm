import { useEffect, useState } from "react";
import { Order, OrderEvent, OrderSummary, api, fmtAddr, money, when } from "../api";
import { ErrorBox, Status, useAsync } from "../components";

export function OrderDetail({ order, history }: { order: Order; history?: OrderEvent[] }) {
  return (
    <div className="panel">
      <h3>{order.id} <Status s={order.status} /></h3>
      <p className="muted">{order.status_description}</p>
      <div className="cols">
        <div>
          <div><b>Placed:</b> {when(order.placed_at)}</div>
          <div><b>Method:</b> {order.shipping_method}</div>
          <div><b>Ship to:</b> {order.ship_name}, {fmtAddr({ line1: order.ship_line1, line2: order.ship_line2,
            city: order.ship_city, state: order.ship_state, zip: order.ship_zip })}</div>
          {order.cancel_reason && <div><b>Cancel reason:</b> {order.cancel_reason}</div>}
        </div>
        <table className="totals">
          <tbody>
            <tr><td>Subtotal</td><td>{money(order.subtotal)}</td></tr>
            <tr><td>Shipping</td><td>{money(order.shipping)}</td></tr>
            <tr><td>Tax</td><td>{money(order.tax)}</td></tr>
            <tr><th>Total</th><th>{money(order.total)}</th></tr>
          </tbody>
        </table>
      </div>
      <table>
        <thead><tr><th>SKU</th><th>Item</th><th>Qty</th><th>Price</th></tr></thead>
        <tbody>{order.items.map((i) => (
          <tr key={i.id}><td><code>{i.sku}</code></td><td>{i.name}</td><td>{i.qty}</td><td>{money(i.unit_price)}</td></tr>
        ))}</tbody>
      </table>
      {history && (<>
        <h4>Status history</h4>
        <table>
          <thead><tr><th>When</th><th>Status</th><th>Note</th><th>By</th></tr></thead>
          <tbody>{history.map((e, i) => (
            <tr key={i}><td>{when(e.ts)}</td><td><Status s={e.status} /></td><td>{e.note}</td><td>{e.actor}</td></tr>
          ))}</tbody>
        </table>
      </>)}
    </div>
  );
}

export default function OrdersPage({ cid }: { cid: string }) {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [sel, setSel] = useState<{ order: Order; history: OrderEvent[] } | null>(null);
  const { err, run } = useAsync();

  useEffect(() => { setSel(null); run(async () => setOrders(await api.orders(cid))); }, [cid]); // eslint-disable-line

  const open = (oid: string) => run(async () => {
    const [order, history] = await Promise.all([api.order(oid), api.history(oid)]);
    setSel({ order, history });
  });

  return (
    <section>
      <h2>Order Status <small>Order Status Service · SOP-200</small></h2>
      <table className="clickable">
        <thead><tr><th>Order</th><th>Placed</th><th>Items</th><th>Total</th><th>Method</th><th>Status</th></tr></thead>
        <tbody>{orders.map((o) => (
          <tr key={o.id} onClick={() => open(o.id)} className={sel?.order.id === o.id ? "sel" : ""}>
            <td><b>{o.id}</b></td><td>{when(o.placed_at)}</td><td title={o.items?.join("\n")}>{o.item_count}{o.items?.length ? <span className="muted"> · {o.items[0].split(",")[0]}{o.items.length > 1 ? ` +${o.items.length - 1}` : ""}</span> : null}</td>
            <td>{money(o.total)}</td><td>{o.shipping_method}</td><td><Status s={o.status} /></td>
          </tr>
        ))}</tbody>
      </table>
      <ErrorBox err={err} />
      {sel && <OrderDetail order={sel.order} history={sel.history} />}
    </section>
  );
}
