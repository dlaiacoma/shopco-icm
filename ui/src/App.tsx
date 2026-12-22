import { useEffect, useRef, useState } from "react";
import { Customer, api } from "./api";
import AddressesPage from "./pages/AddressesPage";
import OrdersPage from "./pages/OrdersPage";
import TrackingPage from "./pages/TrackingPage";
import OrderMgmtPage from "./pages/OrderMgmtPage";
import AssistantPage from "./assistant/AssistantPage";
import ComparePage from "./compare/ComparePage";
import BenchmarkPage from "./benchmark/BenchmarkPage";

const TABS = [
  { id: "addresses", label: "Addresses" },
  { id: "orders", label: "Order Status" },
  { id: "tracking", label: "Tracking" },
  { id: "manage", label: "Order Management" },
] as const;
type OpsTab = (typeof TABS)[number]["id"];
type Tab = OpsTab | "assistant" | "rag" | "compare" | "bench";
const AI_TABS = [
  { id: "assistant", label: "✦ Assistant (ICM)" },
  { id: "rag", label: "✦ Assistant (RAG)" },
  { id: "compare", label: "⇄ Compare" },
  { id: "bench", label: "▤ Benchmark" },
] as const;

/** "Platform Operations" menu: the four legacy screens, one per service. */
function OpsMenu({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, []);
  const current = TABS.find((t) => t.id === tab);
  return (
    <div className="ops" ref={ref}>
      <button className={`ops-btn ${current ? "on" : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Platform Operations{current && <span className="ops-cur">: {current.label}</span>} <span className="caret">▾</span>
      </button>
      {open && (
        <div className="ops-menu" role="menu">
          {TABS.map((t) => (
            <button key={t.id} role="menuitem" className={tab === t.id ? "on" : ""} onClick={() => { setTab(t.id); setOpen(false); }}>
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [cid, setCid] = useState("C-1001");
  const [tab, setTab] = useState<Tab>("orders");
  const [down, setDown] = useState(false);

  useEffect(() => { api.customers().then(setCustomers).catch(() => setDown(true)); }, []);
  const cust = customers.find((c) => c.id === cid);

  return (
    <div className={AI_TABS.some((t) => t.id === tab) ? "app modern" : "app legacy"}>
      <header>
        <div className="brand">ShopCo <span>Care Console</span> <em>v2.3</em></div>
        <nav>
          <OpsMenu tab={tab} setTab={setTab} />
          <div className="nav-ai">
            {AI_TABS.map((t) => (
              <a key={t.id} className={`ai-tab ${tab === t.id ? "on" : ""}`} onClick={() => setTab(t.id)}>{t.label}</a>
            ))}
          </div>
        </nav>
        <div className="who">
          Customer:&nbsp;
          <select value={cid} onChange={(e) => setCid(e.target.value)}>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.id}: {c.first_name} {c.last_name}</option>)}
          </select>
        </div>
      </header>
      {down && <div className="error">Can't reach the services. Start them with <code>python -m services.run_services</code>.</div>}
      {cust && !AI_TABS.some((t) => t.id === tab) && (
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
        {tab === "compare" && cust && <ComparePage customer={cust} />}
        {tab === "bench" && <BenchmarkPage />}
      </main>
    </div>
  );
}
