import { useEffect, useRef, useState } from "react";
import { Customer } from "../api";
import { CtxFile, Proposal, System, TraceEvent, TurnResult, agentFor } from "./agentApi";
import "./assistant.css";

type Item =
  | { kind: "user"; text: string }
  | { kind: "bot"; text: string; rated?: "up" | "down" }
  | { kind: "action"; proposal: Proposal }
  | { kind: "note"; text: string };

const SUGGESTIONS = [
  "Where's my order?",
  "Can you track my shoes?",
  "Cancel my rain jacket order",
  "I moved. Update my address to 221 River St, Hoboken NJ 07030",
  "Make it 2 daypacks on my newest order",
  "Send my open order to my work address instead",
];

const ACTION_LABEL: Record<string, string> = {
  cancel_order: "Cancel order", change_ship_to: "Change ship-to address", change_quantity: "Change quantity",
  add_saved_address: "Save new address", update_saved_address: "Update saved address",
};

function Params({ p }: { p: Record<string, unknown> }) {
  const addr = "line1" in p ? [p.line1, p.line2, p.city, p.state, p.zip].filter(Boolean).join(", ") : null;
  const rest = Object.entries(p).filter(([k]) => !["line1", "line2", "city", "state", "zip"].includes(k));
  return (
    <dl>
      {rest.map(([k, v]) => <div key={k}><dt>{k.replace(/_/g, " ")}</dt><dd>{String(v)}</dd></div>)}
      {addr && <div><dt>address</dt><dd>{addr}</dd></div>}
    </dl>
  );
}

export default function AssistantPage({ customer, system = "icm" }: { customer: Customer; system?: System }) {
  const agent = agentFor(system);
  const [sid, setSid] = useState("");
  const [run, setRun] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState("00-intake");
  const [stages, setStages] = useState<string[]>([]);
  const [completed, setCompleted] = useState<string[]>([]);
  const [ctx, setCtx] = useState<CtxFile[]>([]);
  const [trace, setTrace] = useState<TraceEvent[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [viewer, setViewer] = useState<{ path: string; text: string } | null>(null);
  const [err, setErr] = useState("");
  const [model, setModel] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const start = async () => {
    setItems([]); setTrace([]); setCtx([]); setFiles([]); setCompleted([]); setErr(""); setStage("00-intake");
    try {
      const h = await agent.health();
      setStages(h.stages); setModel(h.model);
      if (!h.has_key) setErr("The agent server has no ANTHROPIC_API_KEY. Set it and restart the agent.");
      const s = await agent.start(customer.id);
      setSid(s.session_id); setRun(s.run);
    } catch (e) {
      setErr(`${system === "icm" ? "ICM agent" : "RAG agent"} not reachable (${String(e)}). Start it with: ` +
        (system === "icm" ? "cd agent && npm start" : "python -m rag.server"));
    }
  };
  useEffect(() => { start(); }, [customer.id, system]); // eslint-disable-line
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [items, busy]);

  const absorb = (r: TurnResult) => {
    setItems((cur) => {
      let next = cur.map((it) => it.kind === "action" && r.proposal && it.proposal.id === r.proposal.id
        ? { ...it, proposal: r.proposal } : it);
      next = [...next, ...r.replies.map((t) => ({ kind: "bot" as const, text: t }))];
      if (r.pending && !next.some((it) => it.kind === "action" && it.proposal.id === r.pending!.id))
        next.push({ kind: "action", proposal: r.pending });
      return next;
    });
    setStage(r.stage); setCtx(r.context); setFiles(r.files);
    setCompleted(r.completed.map((c) => c.stage));
    setTrace((t) => [...t, ...r.trace]);
  };

  const send = async (text: string) => {
    if (!text.trim() || busy) return;
    setInput(""); setErr("");
    setItems((c) => [...c, { kind: "user", text }]);
    setBusy(true);
    try { absorb(await agent.send(sid, text)); } catch (e) { setErr(String(e)); } finally { setBusy(false); }
  };

  const decide = async (p: Proposal, d: "confirm" | "decline") => {
    setBusy(true); setErr("");
    setItems((c) => c.map((it) => it.kind === "action" && it.proposal.id === p.id
      ? { ...it, proposal: { ...p, status: d === "confirm" ? "confirmed" : "declined" } } : it));
    try { absorb(await agent.decide(sid, p.id, d)); } catch (e) { setErr(String(e)); } finally { setBusy(false); }
  };

  const rate = async (idx: number, text: string, rating: "up" | "down") => {
    const comment = rating === "down" ? window.prompt("What went wrong? (optional)") ?? undefined : undefined;
    setItems((c) => c.map((it, j) => (j === idx && it.kind === "bot" ? { ...it, rated: rating } : it)));
    try { await agent.feedback(sid, rating, text, comment || undefined); } catch (e) { setErr(String(e)); }
  };

  const open = async (path: string) => setViewer({ path, text: await agent.file(path) });
  const pending = items.some((it) => it.kind === "action" && it.proposal.status === "pending");
  const ctxTotal = ctx.reduce((a, f) => a + f.tokens, 0);

  return (
    <div className="assist">
      <div className="chat">
        <div className="chat-head">
          <div>
            <b>ShopCo Assistant</b> <span className={`sys-badge ${system}`}>{system === "icm" ? "ICM" : "LangGraph RAG"}</span>
            <span className="sub">Signed in as {customer.first_name} {customer.last_name} · {customer.id}</span>
          </div>
          <button className="ghost" onClick={start}>New conversation</button>
        </div>
        <div className="msgs">
          {items.length === 0 && (
            <div className="empty">
              <p>Hi {customer.first_name}! Ask about an order, tracking, or your addresses.</p>
              <div className="chips">{SUGGESTIONS.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
            </div>
          )}
          {items.map((it, i) => {
            if (it.kind === "user") return <div key={i} className="bubble me">{it.text}</div>;
            if (it.kind === "bot") return (
              <div key={i} className="bot-row">
                <div className="bubble bot">{it.text}</div>
                <div className={`rate ${it.rated ? "done" : ""}`}>
                  {it.rated ? (it.rated === "up" ? "👍 Thanks!" : "👎 Feedback sent") : (<>
                    <button title="Helpful" onClick={() => rate(i, it.text, "up")}>👍</button>
                    <button title="Not helpful" onClick={() => rate(i, it.text, "down")}>👎</button>
                  </>)}
                </div>
              </div>
            );
            if (it.kind === "note") return <div key={i} className="note">{it.text}</div>;
            const p = it.proposal;
            return (
              <div key={i} className={`card st-${p.status}`}>
                <div className="card-h">
                  <span className="pill">{p.status === "pending" ? "Needs your OK" : p.status}</span>
                  <b>{ACTION_LABEL[p.action] ?? p.action}</b>
                </div>
                <div className="card-sum">{p.summary}</div>
                <Params p={p.params} />
                {p.status === "pending" ? (
                  <div className="card-btns">
                    <button className="confirm" disabled={busy} onClick={() => decide(p, "confirm")}>Confirm</button>
                    <button className="decline" disabled={busy} onClick={() => decide(p, "decline")}>Decline</button>
                  </div>
                ) : <div className="card-status">{p.status === "confirmed" ? "✓ Confirmed" : p.status === "declined" ? "Declined" : "✗ Failed"}</div>}
                <div className="card-foot">The assistant can't make changes. This runs only when you click Confirm.</div>
              </div>
            );
          })}
          {busy && <div className="bubble bot typing"><span /><span /><span /></div>}
          <div ref={bottom} />
        </div>
        {err && <div className="err">{err}</div>}
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} disabled={!sid || pending}
            placeholder={pending ? "Confirm or decline the change above…" : "Type a message…"} />
          <button disabled={!sid || busy || pending || !input.trim()}>Send</button>
        </form>
      </div>

      <aside className="inspector">
        <h4>{system === "icm" ? "ICM inspector" : "RAG inspector"} <span className="sub">{model}</span></h4>
        <section>
          <div className="lbl">{system === "icm" ? "Pipeline" : "Agents (supervisor routes each message)"}</div>
          <div className="stages">
            {stages.map((s) => (
              <button key={s} className={`stage ${s === stage ? "cur" : ""} ${completed.includes(s) ? "done" : ""}`}
                onClick={() => system === "icm" && open(`stages/${s}/CONTEXT.md`)} title={system === "icm" ? "View stage contract" : s}>{s}</button>
            ))}
          </div>
        </section>
        <section>
          <div className="lbl">{system === "icm" ? "Context loaded for" : "Chunks retrieved for"} <b>{stage}</b> <span className="sub">~{ctxTotal.toLocaleString()} tokens</span></div>
          <table>
            <tbody>{ctx.map((f, i) => (
              <tr key={i} className={f.missing ? "missing" : ""}>
                <td><span className={`layer ${f.layer}`}>{f.layer}</span></td>
                <td><a onClick={() => !f.file.endsWith("/") && open(f.file)}>{f.file}</a>
                  {f.scope !== "all" && <div className="scope">{f.scope}</div>}</td>
                <td className="num">{f.tokens}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <section>
          <div className="lbl">Activity</div>
          <ol className="trace">{trace.filter((t) => !["llm", "user", "reply", "event"].includes(t.type)).slice(-40).map((t, i) => (
            <li key={i} className={t.type}>
              {t.type === "context" && <>▶ entered <b>{String(t.stage)}</b> ({String(t.total_tokens)} tok)</>}
              {t.type === "tool" && <>{t.ok ? "✓" : "✗"} {String(t.name)} <code>{JSON.stringify(t.input)}</code> <span className="sub">{String(t.ms)}ms</span></>}
              {t.type === "tool_denied" && <>⛔ {String(t.name)} denied in this stage</>}
              {t.type === "complete_stage" && <>⇢ {String(t.from)} → <b>{String(t.to)}</b></>}
              {t.type === "proposal" && <>✋ proposed <b>{String(t.action)}</b></>}
              {t.type === "proposal_rejected" && <>✗ proposal rejected: {String(t.problem)}</>}
              {t.type === "route" && <>⇢ supervisor → <b>{String(t.to)}</b></>}
              {t.type === "route_fallback" && <>⚠ supervisor didn't call route (fallback)</>}
              {t.type === "retrieval" && <>🔎 retrieved {(t.chunks as { id: string }[]).map((c) => c.id).join(", ")}</>}
              {t.type === "action_executed" && <>✅ {String(t.action)} executed after Confirm</>}
              {["router_violation", "grounding_violation", "ask_rejected", "auto_close", "premature_finish", "loop_stopped", "no_reply"].includes(t.type) && <>🛡 {t.type}</>}
            </li>
          ))}</ol>
        </section>
        <section>
          <div className="lbl">Run folder <span className="sub">{run}</span></div>
          <ul className="files">{files.map((f) => (
            <li key={f}><a onClick={() => open(`${run}/${f}`)}>{f}</a></li>
          ))}</ul>
        </section>
      </aside>

      {viewer && (
        <div className="viewer" onClick={() => setViewer(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            <div className="viewer-h"><code>{viewer.path}</code><button onClick={() => setViewer(null)}>✕</button></div>
            <pre>{viewer.text}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
