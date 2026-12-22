// ▤ Benchmark: runs the 10-question test set against both agents and shows how they compare.
// The runner lives in agent/src/bench.ts; this page starts it, follows its progress and reads saved runs.
import { Fragment, useCallback, useEffect, useState } from "react";
import "./benchmark.css";

type System = "icm" | "rag";
type Result = "first" | "nudged" | "unsolved" | "error";
interface Sum { answers: number; first: number; nudged: number; solved: number; errors: number; median_ms: number;
  input_tokens: number; output_tokens: number; model_calls: number; load_ms: number; truncated: number }
interface Answer { system: System; question: string; round: number; result: Result; why: string[]; ms: number; messages: number;
  input_tokens: number; output_tokens: number; run: string; chat: { who: "customer" | "agent"; text: string; ms?: number; nudge?: boolean; card?: string }[] }
interface Question { id: string; topic: string; customer_id: string; expected: string; steps: { say: string }[] }
interface Run { id: string; started: string; status: "running" | "done" | "stopped" | "failed"; error?: string; rounds: number; test_set?: string; model: string; total: number;
  now: { system: System; question: string; round: number } | null; questions: Question[]; answers: Answer[];
  summary: { icm: Sum; rag: Sum; questions: { id: string; icm: Sum; rag: Sum }[] } }
interface RunInfo { id: string; started: string; status: Run["status"]; rounds: number; test_set: string; answered: number; total: number }

const SYS: System[] = ["icm", "rag"];
const NAME: Record<System, string> = { icm: "ICM", rag: "RAG" };
const LABEL: Record<Result, string> = { first: "✓ Solved", nudged: "↻ Solved after a follow-up", unsolved: "✗ Not solved", error: "! Error" };
// $ per million tokens (input, output), from Anthropic's pricing page on 2026-12-21. Standard rates, no prompt caching.
const PRICES = { "Haiku 5.5": [0.1, 0.5], "Sonnet 5.6": [2, 10], "Opus 5.6": [4, 20] } as const;
type PriceKey = keyof typeof PRICES;

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const num = (n: number) => n.toLocaleString("en-US");
const when = (iso: string) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/agent/bench${path}`, body === undefined ? undefined
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d) throw new Error(d?.error ?? "Can't reach the ICM agent, which runs the benchmark. Restart it with start-all.ps1");
  return d as T;
}

function Tile({ title, note, icm, rag, better }: { title: string; note: string; icm: string; rag: string; better: System | null }) {
  return (
    <section className="b-tile">
      <h3>{title}</h3>
      {SYS.map((s) => (
        <div key={s} className={`b-val ${better === s ? "better" : ""}`}>
          <span className={`key ${s}`} />{NAME[s]}<b>{s === "icm" ? icm : rag}</b>
        </div>
      ))}
      <p>{note}</p>
    </section>
  );
}

/** One pair of bars per question. Hover or focus a row for exact values; the table below holds them all. */
function Bars({ title, run, value, format }: { title: string; run: Run; value: (s: Sum) => number; format: (n: number) => string }) {
  const rows = run.summary.questions;
  const max = Math.max(1, ...rows.flatMap((q) => SYS.map((s) => value(q[s]))));
  return (
    <section className="b-card">
      <h3>{title}</h3>
      <div className="b-bars">
        {rows.map((q) => {
          const topic = run.questions.find((x) => x.id === q.id)!.topic;
          return (
            <div key={q.id} className="b-row" tabIndex={0} aria-label={`${topic}: ${SYS.map((s) => `${NAME[s]} ${q[s].answers ? format(value(q[s])) : "not run"}`).join(", ")}`}>
              <span className="b-topic">{topic}</span>
              <div className="b-pair">
                {SYS.map((s) => <div key={s} className={`bar ${s}`} style={{ width: `${(value(q[s]) / max) * 100}%` }} />)}
              </div>
              <div className="b-tip" role="presentation">
                {SYS.map((s) => <div key={s}><span className={`key ${s}`} /><b>{q[s].answers ? format(value(q[s])) : "–"}</b> {NAME[s]}</div>)}
              </div>
            </div>
          );
        })}
      </div>
      <div className="b-axis"><span>0</span><span>{format(max)}</span></div>
    </section>
  );
}

function Verdict({ sum }: { sum: Sum }) {
  if (!sum.answers) return <span className="b-res none">–</span>;
  const r: Result = sum.errors === sum.answers ? "error" : sum.first === sum.answers ? "first" : sum.solved === sum.answers ? "nudged" : "unsolved";
  const many = sum.answers > 1;
  const partly = many && sum.solved > 0 && sum.solved < sum.answers;
  const text = many && r !== "error"
    ? `${LABEL[r][0]} Solved ${sum.solved} of ${sum.answers} times${sum.nudged ? `, ${sum.nudged} after a follow-up` : ""}`.replace(/^✗(?= Solved [1-9])/, "~")
    : LABEL[r];
  return (
    <span className={`b-res ${partly ? "mixed" : r}`}>
      {text}
      {!!sum.answers && sum.errors < sum.answers && <small>{secs(sum.median_ms)} · {num(sum.input_tokens)} tokens in</small>}
    </span>
  );
}

export default function BenchmarkPage() {
  const [runs, setRuns] = useState<RunInfo[]>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [live, setLive] = useState(false);
  const [rounds, setRounds] = useState(1);
  const [price, setPrice] = useState<PriceKey>("Sonnet 5.6");
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async (pick?: string) => {
    try {
      const d = await call<{ running: Run | null; last_error: string | null; runs: RunInfo[] }>("");
      setRuns(d.runs); setLive(!!d.running);
      const id = pick ?? d.runs[0]?.id;
      if (d.running && !pick) setRun(d.running);
      else if (id) setRun(await call<Run>(`/${id}`));
      setErr(d.last_error ? `The last benchmark stopped early: ${d.last_error}` : "");
    } catch (e) { setErr((e as Error).message); }
    setLoaded(true);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (!live) return; const t = setInterval(() => refresh(), 2000); return () => clearInterval(t); }, [live, refresh]);

  const start = async () => {
    setBusy(true); setErr("");
    try { await call("/start", { rounds }); setOpen(null); await refresh(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const stop = async () => { try { await call("/stop", {}); } catch (e) { setErr((e as Error).message); } };

  const S = run?.summary;
  const both = !!S && S.icm.answers > 0 && S.rag.answers > 0;
  const equal = !!S && S.icm.answers === S.rag.answers;
  const lower = (a: number, b: number): System | null => (!both || !equal || a === b ? null : a < b ? "icm" : "rag");
  const cost = (s: Sum) => ((s.input_tokens * PRICES[price][0] + s.output_tokens * PRICES[price][1]) / 1e6) * 1000;
  const truncated = S ? S.icm.truncated + S.rag.truncated : 0;
  const title = (id: string) => run?.questions.find((q) => q.id === id);

  return (
    <div className="bench">
      <div className="b-head">
        <div>
          <h1>Benchmark</h1>
          <p>10 customer questions, asked to each agent one at a time. If the first answer falls short, the customer follows up once.</p>
        </div>
        <div className="b-ctl">
          {runs.length > 0 && !live && (
            <select aria-label="Saved run" value={run?.id ?? ""} onChange={(e) => { setOpen(null); refresh(e.target.value); }}>
              {runs.map((r) => <option key={r.id} value={r.id}>{when(r.started)} · {r.rounds}× · {r.test_set.split(" ").pop()}{r.answered < r.total ? ` · partial (${r.answered}/${r.total})` : ""}</option>)}
            </select>
          )}
          {live ? <button className="stop" onClick={stop}>Stop</button> : <>
            <select aria-label="Times to ask each question" value={rounds} onChange={(e) => setRounds(+e.target.value)}>
              <option value={1}>Ask once</option><option value={3}>Ask 3 times</option>
            </select>
            <button onClick={start} disabled={busy}>{busy ? "Starting…" : "Run benchmark"}</button>
          </>}
        </div>
      </div>

      {err && <div className="b-err" role="alert">{err}</div>}
      {live && run && (
        <div className="b-live" role="status">
          <div className="b-prog"><div style={{ width: `${(run.answers.length / run.total) * 100}%` }} /></div>
          {run.answers.length} of {run.total} answers{run.now && <> · asking {NAME[run.now.system]}: “{title(run.now.question)?.steps[0].say}”</>}
        </div>
      )}
      {loaded && !run && !err && <div className="b-empty"><b>No results yet.</b> Press Run benchmark. Avoid chatting with the agents while it runs, because that would slow it down and skew the times.</div>}

      {run && S && run.answers.length > 0 && <>
        <div className="b-tiles">
          <Tile title="Solved" note={`${NAME.icm} needed a follow-up for ${S.icm.nudged} of these, ${NAME.rag} for ${S.rag.nudged}`}
            icm={S.icm.answers ? `${S.icm.solved} of ${S.icm.answers}` : "–"} rag={S.rag.answers ? `${S.rag.solved} of ${S.rag.answers}` : "–"} better={lower(-S.icm.solved, -S.rag.solved)} />
          <Tile title="Time per question" note="Median, including any follow-up"
            icm={S.icm.answers ? secs(S.icm.median_ms) : "–"} rag={S.rag.answers ? secs(S.rag.median_ms) : "–"} better={lower(S.icm.median_ms, S.rag.median_ms)} />
          <Tile title="Input tokens per question" note={`Average, over ${S.icm.model_calls} model calls for ICM and ${S.rag.model_calls} for RAG`}
            icm={S.icm.answers ? num(S.icm.input_tokens) : "–"} rag={S.rag.answers ? num(S.rag.input_tokens) : "–"} better={lower(S.icm.input_tokens, S.rag.input_tokens)} />
          <Tile title="Cost per 1,000 questions" note={`Estimate if these tokens ran on Claude ${price}. Running locally is free`}
            icm={S.icm.answers ? `$${cost(S.icm).toFixed(2)}` : "–"} rag={S.rag.answers ? `$${cost(S.rag).toFixed(2)}` : "–"} better={lower(cost(S.icm), cost(S.rag))} />
        </div>
        <div className="b-legend">
          {SYS.map((s) => <span key={s}><span className={`key ${s}`} />{s === "icm" ? "ICM agent" : "LangGraph RAG"}</span>)}
          <span className="b-bold">Bold = better</span>
          <label>Price as <select value={price} onChange={(e) => setPrice(e.target.value as PriceKey)}>{Object.keys(PRICES).map((k) => <option key={k}>{k}</option>)}</select></label>
        </div>
        {truncated > 0 && <div className="b-err">{truncated} model call(s) had a prompt too long for the context window, so those answers aren't a fair test. Raise LOCAL_NUM_CTX for both agents.</div>}

        <div className="b-charts">
          <Bars title="Time per question" run={run} value={(s) => s.median_ms} format={secs} />
          <Bars title="Input tokens per question" run={run} value={(s) => s.input_tokens} format={num} />
        </div>

        <section className="b-card">
          <h3>Every question</h3>
          <div className="b-scroll"><table>
            <thead><tr><th>Customer asks</th><th>ICM</th><th>RAG</th></tr></thead>
            <tbody>
              {S.questions.map((r) => {
                const q = title(r.id)!; const on = open === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr>
                      <td><button className="b-q" aria-expanded={on} onClick={() => setOpen(on ? null : r.id)}><i>{on ? "▾" : "▸"}</i> {q.steps[0].say}</button><small>{q.topic}</small></td>
                      <td><Verdict sum={r.icm} /></td><td><Verdict sum={r.rag} /></td>
                    </tr>
                    {on && (
                      <tr className="b-detail"><td colSpan={3}>
                        <p><b>A good answer:</b> {q.expected}</p>
                        <div className="b-chats">
                          {SYS.map((s) => (
                            <div key={s}>
                              <h4><span className={`key ${s}`} />{s === "icm" ? "ICM agent" : "LangGraph RAG"}</h4>
                              {run.answers.filter((a) => a.system === s && a.question === r.id).map((a) => (
                                <div key={a.round} className="b-chat">
                                  <div className={`b-res ${a.result}`}>{run.rounds > 1 && `Round ${a.round}: `}{LABEL[a.result]}</div>
                                  {a.why.length > 0 && <p className="b-why">Why: {a.why.join("; ")}</p>}
                                  {a.chat.map((m, i) => (
                                    <div key={i} className={`msg ${m.who}`}>
                                      {m.nudge && <small>Follow-up</small>}
                                      {m.text}
                                      {m.card && <div className="b-cardnote">Confirmation card: {m.card}</div>}
                                      {m.ms !== undefined && <small>{secs(m.ms)}</small>}
                                    </div>
                                  ))}
                                  <code>{a.run}</code>
                                </div>
                              ))}
                            </div>
                          ))}
                        </div>
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table></div>
        </section>
        <p className="b-foot">Answers are graded automatically by looking for the facts, or the confirmation card, that each question needs. Open a question to judge the wording yourself. Model: {run.model}. Test set: {run.test_set ?? "Customer questions v1"}. Compare only runs that used the same version. {run.rounds === 1 && "Answers vary from run to run, so ask 3 times before drawing conclusions."}</p>
      </>}
    </div>
  );
}
