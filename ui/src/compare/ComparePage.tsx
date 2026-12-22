// ⇄ Compare: one question goes to the ICM agent and the LangGraph RAG agent at the same time.
// Answers are shown side by side per question, with how each system got there and where they agree.
import { useEffect, useRef, useState } from "react";
import { Customer } from "../api";
import { Proposal, System, TraceEvent, TurnResult, agentFor } from "../assistant/agentApi";
import "./compare.css";

const SYSTEMS: System[] = ["icm", "rag"];
const NAME: Record<System, string> = { icm: "ICM agent", rag: "LangGraph RAG" };
const SUGGESTIONS = [
  "What active orders do I have?",
  "Where are my running shoes?",
  "Cancel my rain jacket order",
  "Please cancel SO-240270",
  "Can I get a refund on my last order?",
  "hi",
];
const ORDER_RE = /\bSO-\d{6}\b/g;
const STATUS_WORDS = ["placed", "processing", "packed", "shipped", "out for delivery", "delivered", "cancelled", "exception"];

interface Answer {
  replies: string[]; ms: number; path: string[]; tools: { name: string; ok: boolean }[];
  modelCalls: number; inputTokens: number; ctxTokens: number; guards: string[];
  pending: Proposal | null; proposal?: Proposal; followUp?: string[]; error?: string;
}
interface Row { q: string; a: Partial<Record<System, Answer | "loading">> }

function summarize(r: TurnResult, ms: number, sys: System): Answer {
  const t = r.trace as TraceEvent[];
  const path: string[] = [];
  const push = (s: unknown) => { const v = String(s); if (v && path[path.length - 1] !== v) path.push(v); };
  for (const e of t) {
    if (sys === "icm" && e.type === "context") push(e.stage);
    if (sys === "rag" && e.type === "route") { push("supervisor"); if (e.to !== "respond") push(e.to); }
  }
  return {
    replies: r.replies, ms, path: path.length ? path : [r.stage],
    tools: t.filter((e) => e.type === "tool").map((e) => ({ name: String(e.name), ok: !!e.ok })),
    modelCalls: t.filter((e) => e.type === "llm").length,
    inputTokens: t.filter((e) => e.type === "llm").reduce((a, e) => a + (((e.usage as { input_tokens?: number } | null)?.input_tokens) ?? 0), 0),
    ctxTokens: r.context.reduce((a, f) => a + f.tokens, 0),
    guards: t.filter((e) => ["router_violation", "grounding_violation", "ask_rejected", "auto_close", "route_fallback", "premature_finish", "loop_stopped", "no_reply"].includes(e.type)).map((e) => e.type),
    pending: r.pending,
  };
}

function facts(a?: Answer | "loading") {
  if (!a || a === "loading" || a.error) return { ids: new Set<string>(), statuses: new Set<string>() };
  const card = a.pending ?? a.proposal;
  const text = [...a.replies, ...(a.followUp ?? []), card?.summary ?? "", JSON.stringify(card?.params ?? {})].join(" ");
  return { ids: new Set(text.match(ORDER_RE) ?? []),
           statuses: new Set(STATUS_WORDS.filter((w) => text.toLowerCase().includes(w))) };
}

function Agreement({ row }: { row: Row }) {
  const [i, r] = [facts(row.a.icm), facts(row.a.rag)];
  if (row.a.icm === "loading" || row.a.rag === "loading" || !row.a.icm || !row.a.rag) return null;
  const both = [...i.ids].filter((x) => r.ids.has(x));
  const onlyI = [...i.ids].filter((x) => !r.ids.has(x));
  const onlyR = [...r.ids].filter((x) => !i.ids.has(x));
  const act = (a: Answer) => (a.pending ?? a.proposal)?.action ?? null;
  const pI = act(row.a.icm as Answer), pR = act(row.a.rag as Answer);
  const same = !onlyI.length && !onlyR.length && pI === pR;
  return (
    <div className={`agree ${same ? "same" : "diff"}`}>
      <b>{same ? "✓ Same facts" : "≠ Answers differ"}</b>
      {both.length > 0 && <span>Both name {both.join(", ")}</span>}
      {onlyI.length > 0 && <span className="only icm">Only ICM: {onlyI.join(", ")}</span>}
      {onlyR.length > 0 && <span className="only rag">Only RAG: {onlyR.join(", ")}</span>}
      {pI !== pR && <span>Proposed: ICM {pI ?? "nothing"} · RAG {pR ?? "nothing"}</span>}
      {!i.ids.size && !r.ids.size && pI === pR && <span>No order numbers in either answer</span>}
    </div>
  );
}

export default function ComparePage({ customer }: { customer: Customer }) {
  const clients = { icm: agentFor("icm"), rag: agentFor("rag") };
  const [sid, setSid] = useState<Partial<Record<System, string>>>({});
  const [model, setModel] = useState<Partial<Record<System, string>>>({});
  const [down, setDown] = useState<Partial<Record<System, string>>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);

  const start = async () => {
    setRows([]); setSid({}); setDown({});
    await Promise.all(SYSTEMS.map(async (s) => {
      try {
        const h = await clients[s].health();
        const r = await clients[s].start(customer.id);
        setModel((m) => ({ ...m, [s]: h.model })); setSid((x) => ({ ...x, [s]: r.session_id }));
      } catch (e) {
        setDown((d) => ({ ...d, [s]: `${NAME[s]} not reachable: ${String((e as Error).message ?? e)}. Start it with ` +
          (s === "icm" ? "cd agent && npm start" : "python -m rag.server") }));
      }
    }));
  };
  useEffect(() => { start(); }, [customer.id]); // eslint-disable-line
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth" }); }, [rows]);

  const update = (idx: number, s: System, a: Answer | "loading") =>
    setRows((rs) => rs.map((r, j) => (j === idx ? { ...r, a: { ...r.a, [s]: a } } : r)));

  const ask = (q: string) => {
    if (!q.trim()) return;
    setInput("");
    const idx = rows.length;
    const live = SYSTEMS.filter((s) => sid[s]);
    setRows((rs) => [...rs, { q, a: Object.fromEntries(live.map((s) => [s, "loading"])) }]);
    // Both requests leave at the same moment; each column fills in as its system answers.
    live.forEach(async (s) => {
      const t0 = performance.now();
      try { update(idx, s, summarize(await clients[s].send(sid[s]!, q), Math.round(performance.now() - t0), s)); }
      catch (e) { update(idx, s, { replies: [], ms: Math.round(performance.now() - t0), path: [], tools: [], modelCalls: 0,
        inputTokens: 0, ctxTokens: 0, guards: [], pending: null, error: String((e as Error).message ?? e) }); }
    });
  };

  const decide = async (idx: number, s: System, a: Answer, d: "confirm" | "decline") => {
    const p = a.pending!;
    update(idx, s, { ...a, pending: null, proposal: { ...p, status: d === "confirm" ? "confirmed" : "declined" } });
    try {
      const r = await clients[s].decide(sid[s]!, p.id, d);
      update(idx, s, { ...a, pending: null, proposal: r.proposal ?? { ...p, status: d === "confirm" ? "confirmed" : "declined" }, followUp: r.replies });
    } catch (e) { update(idx, s, { ...a, error: String((e as Error).message ?? e) }); }
  };

  const busy = rows.some((r) => SYSTEMS.some((s) => r.a[s] === "loading"));
  const pending = rows.some((r) => SYSTEMS.some((s) => { const a = r.a[s]; return a && a !== "loading" && a.pending; }));
  const answered = (s: System) => rows.map((r) => r.a[s]).filter((a): a is Answer => !!a && a !== "loading" && !a.error);
  const avg = (s: System) => { const a = answered(s); return a.length ? Math.round(a.reduce((x, y) => x + y.ms, 0) / a.length) : 0; };

  return (
    <div className="compare">
      <div className="cmp-head">
        <div>
          <b>⇄ Compare</b> <span className="sub">One question, two architectures. Signed in as {customer.first_name} {customer.last_name} · {customer.id}</span>
        </div>
        <div className="cmp-stats">
          {SYSTEMS.map((s) => (
            <span key={s} className={`stat ${s}`}><b>{NAME[s]}</b> {model[s] ?? "…"}{answered(s).length ? ` · avg ${(avg(s) / 1000).toFixed(1)}s` : ""}</span>
          ))}
          <button className="ghost" onClick={start}>New conversation</button>
        </div>
      </div>
      {SYSTEMS.map((s) => down[s] && <div key={s} className="err">{down[s]}</div>)}

      <div className="cmp-cols-head"><div className="icm">ICM agent</div><div className="rag">LangGraph RAG</div></div>
      <div className="cmp-body">
        {rows.length === 0 && (
          <div className="empty">
            <p>Ask once and both assistants answer at the same time.</p>
            <div className="chips">{SUGGESTIONS.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>
          </div>
        )}
        {rows.map((row, idx) => (
          <div key={idx} className="cmp-row">
            <div className="q">🗨 {row.q}</div>
            <div className="cells">
              {SYSTEMS.map((s) => {
                const a = row.a[s];
                if (!a) return <div key={s} className={`cell ${s} off`}>Not running</div>;
                if (a === "loading") return <div key={s} className={`cell ${s}`}><div className="typing"><span /><span /><span /></div></div>;
                const p = a.pending ?? a.proposal;
                const otherWrote = SYSTEMS.some((o) => { const x = row.a[o]; return o !== s && x && x !== "loading" && x.proposal?.status === "confirmed"; });
                return (
                  <div key={s} className={`cell ${s}`}>
                    {a.error ? <div className="err">{a.error}</div> : a.replies.map((t, i) => <p key={i}>{t}</p>)}
                    {p && (
                      <div className={`mini-card st-${p.status}`}>
                        <b>{p.status === "pending" ? "Needs OK:" : p.status === "confirmed" ? "✓ Confirmed:" : "Declined:"}</b> {p.summary || p.action}
                        {p.status === "pending" && (otherWrote
                          ? <div className="note">The other system already made this change (shared demo data). Decline this one.</div>
                          : <div className="note">Both systems write to the same demo data. Confirm in one column only.</div>)}
                        {p.status === "pending" && <div className="btns">
                          <button className="confirm" onClick={() => decide(idx, s, a, "confirm")}>Confirm</button>
                          <button className="decline" onClick={() => decide(idx, s, a, "decline")}>Decline</button>
                        </div>}
                      </div>
                    )}
                    {a.followUp?.map((t, i) => <p key={`f${i}`} className="follow">{t}</p>)}
                    <div className="meta">
                      <span title="Time to answer">⏱ {(a.ms / 1000).toFixed(1)}s</span>
                      <span title={s === "icm" ? "Stages visited" : "Supervisor → agent"}>⇢ {a.path.join(" → ")}</span>
                      <span title="Model calls this turn">🧠 {a.modelCalls}</span>
                      {a.inputTokens > 0 && <span title="Input tokens sent to the model this turn">{a.inputTokens.toLocaleString()} tok in</span>}
                      <span title={s === "icm" ? "Context loaded for the stage" : "Retrieved chunks + prompt"}>📄 {a.ctxTokens.toLocaleString()} tok ctx</span>
                      {a.tools.length > 0 && <span title="Tool calls">🔧 {a.tools.map((t) => `${t.ok ? "" : "✗"}${t.name}`).join(", ")}</span>}
                      {a.guards.length > 0 && <span className="guard" title="Runtime guards / fallbacks">🛡 {a.guards.join(", ")}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
            <Agreement row={row} />
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} disabled={busy || pending}
          placeholder={pending ? "Confirm or decline the pending change(s) above…" : busy ? "Waiting for both systems…" : "Ask both assistants…"} />
        <button disabled={busy || pending || !input.trim() || !SYSTEMS.some((s) => sid[s])}>Ask both</button>
      </form>
    </div>
  );
}
