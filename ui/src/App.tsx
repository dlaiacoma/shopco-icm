import { useEffect, useState } from "react";
import { Customer, api } from "./api";
import AddressesPage from "./pages/AddressesPage";
import OrdersPage from "./pages/OrdersPage";
import TrackingPage from "./pages/TrackingPage";
import OrderMgmtPage from "./pages/OrderMgmtPage";
import AssistantPage from "./assistant/AssistantPage";

const TABS = [
  { id: "addresses", label: "Addresses" },
  { id: "orders", label: "Order Status" },
  { id: "tracking", label: "Tracking" },
  { id: "manage", label: "Order Management" },
] as const;
type Tab = (typeof TABS)[number]["id"] | "assistant" | "rag";

export default function App() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [cid, setCid] = useState("C-1001");
  const [tab, setTab] = useState<Tab>("orders");
  const [down, setDown] = useState(false);

  useEffect(() => { api.customers().then(setCustomers).catch(() => setDown(true)); }, []);
  const cust = customers.find((c) => c.id === cid);

  return (
    <div className={tab === "assistant" || tab === "rag" ? "app modern" : "app legacy"}>
      <header>
        <div className="brand">ShopCo <span>Care Console</span> <em>v2.3</em></div>
        <nav>
          {TABS.map((t) => (
            <a key={t.id} className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}>{t.label}</a>
          ))}
          <a className={`assistant-tab ${tab === "assistant" ? "on" : ""}`} onClick={() => setTab("assistant")}>
            ✦ Assistant (ICM)
          </a>
          <a className={`assistant-tab rag-tab ${tab === "rag" ? "on" : ""}`} onClick={() => setTab("rag")}>
            ✦ Assistant (RAG)
          </a>
        </nav>
        <div className="who">
          Customer:&nbsp;
          <select value={cid} onChange={(e) => setCid(e.target.value)}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.id}: {c.first_name} {c.last_name}</option>)}
          </select>
        </div>
      </header>
      {down && <div className="error">Can't reach the services. Start them with <code>python -m services.run_services</code>.</div>}
      {cust && tab !== "assistant" && tab !== "rag" && (
        <div className="custbar">
          <b>{cust.first_name} {cust.last_name}</b> · {cust.email} · {cust.phone} · {cust.tier} member since {cust.member_since}
        </div>
      )}
      <main>
        {tab === "addresses" && <AddressesPage cid={cid} />}
        {tab === "orders" && <OrdersPage cid={cid} />}
        {tab === "tracking" && <TrackingPage cid={cid} />}
        {tab === "manage" && <OrderMgmtPage cid={cid} />}
        {tab === "assistant" && cust && <AssistantPage key="icm" customer={cust} system="icm" />}
        {tab === "rag" && cust && <AssistantPage key="rag" customer={cust} system="rag" />}
      </main>
    </div>
  );
}
