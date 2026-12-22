// Evaluate step of the improvement loop, and the ICM-vs-RAG benchmark harness.
// Replays golden conversations (improve/evals/cases/*.json) against either system:
//   npm run eval                                  # ICM agent, in-process (services running, freshly seeded)
//   npm run eval -- --system rag                  # LangGraph RAG agent over HTTP (python -m rag.server)
//   npm run eval -- --system rag --runs 5 cr0001  # pass@5 on cases whose id contains "cr0001"
// Writes improve/evals/results/<date>-<system>-<model>.md and improve/benchmarks/<same>.json.
// Exit code 1 if any case fails on any run.
import fs from "node:fs";
import path from "node:path";
import { MODEL, PROVIDER, makeLLM } from "../src/llm.js";
import { createSession, turn, type LLM } from "../src/runtime.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const CASES = path.join(ROOT, "improve", "evals", "cases");
const RESULTS = path.join(ROOT, "improve", "evals", "results");
const BENCH = path.join(ROOT, "improve", "benchmarks");
const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://127.0.0.1:8001";
const RAG_URL = process.env.RAG_URL ?? "http://127.0.0.1:8788/rag";

interface Case {
  id: string; origin: string; customer_id: string; messages: string[];
  expect: {
    final_reply_must_mention?: string[]; final_reply_must_not_mention?: string[];
    final_reply_must_mention_one_of?: string[][];
    forbid_tool_args?: { tool: string; arg: string; on_turn?: number }[];
    no_proposal?: boolean;
    must_propose?: string;               // the conversation must end with this action waiting for Confirm
    must_reach_stages?: string[];        // the conversation must pass through these stages (process, not just output)
    must_end_in_stage?: string;          // e.g. a greeting must stay in 00-intake
    require_tool_on_turn?: { turn: number; any: string[] }[];  // e.g. a follow-up must trigger a fresh lookup
  };
}
type Trace = { type: string; name?: unknown; ok?: unknown; input?: unknown; usage?: { input_tokens?: number; load_ms?: number; truncated?: boolean } | null }[];
interface Turn { replies: string[]; trace: Trace; pending: { action: string } | null }
interface Driver { send(text: string): Promise<Turn>; stage(): string; visited(): string[]; runId(): string }

// ICM stage ids in the cases ↔ the RAG system's agents (the same job, done by a different architecture)
const RAG_STAGE: Record<string, string> = {
  "00-intake": "supervisor", "10-order-status": "order_status_agent", "20-tracking": "tracking_agent",
  "30-address-capture": "account_agent", "31-address-save": "account_agent",
  "40-cancel-check": "order_changes_agent", "41-cancel-submit": "order_changes_agent",
  "50-shipto-capture": "order_changes_agent", "51-shipto-submit": "order_changes_agent",
  "60-qty-select": "order_changes_agent", "61-qty-submit": "order_changes_agent",
};

async function icmDriver(customerId: string, llm: LLM, guards = true): Promise<Driver> {
  const cust = await (await fetch(`${ADDRESS}/customers/${customerId}`)).json();
  const s = createSession(cust, "digital-assistant", { guards });
  return {
    send: async (t) => turn(s, llm, t) as unknown as Turn,
    stage: () => s.stage, visited: () => [...s.completed.map((x) => x.stage), s.stage], runId: () => `icm/runs/${s.id}`,
  };
}

async function ragDriver(customerId: string): Promise<Driver> {
  const post = async (p: string, body: unknown) => {
    const r = await fetch(`${RAG_URL}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.detail ?? `RAG ${r.status}`);
    return d;
  };
  const { session_id } = await post("/sessions", { customer_id: customerId });
  let last: { stage: string; completed: { stage: string }[] } = { stage: "supervisor", completed: [] };
  return {
    send: async (t) => { const r = await post(`/sessions/${session_id}/messages`, { text: t }); last = r; return r; },
    stage: () => last.stage, visited: () => [...last.completed.map((x) => x.stage), last.stage], runId: () => `rag/runs/${session_id}`,
  };
}

export async function runCase(c: Case, llm: LLM, opts: { guards?: boolean; system?: "icm" | "rag" } = {}) {
  const system = opts.system ?? "icm";
  const d = system === "icm" ? await icmDriver(c.customer_id, llm, opts.guards ?? true) : await ragDriver(c.customer_id);
  const st = (x: string) => (system === "rag" ? RAG_STAGE[x] ?? x : x);
  const failures: string[] = [];
  const m = { turns: 0, ms: [] as number[], llm_calls: 0, input_tokens: 0, tool_calls: 0, corrections: 0, load_ms: 0, truncated: 0 };
  let final = "";
  let pendingAction: string | null = null;
  for (let i = 0; i < c.messages.length; i++) {
    const t0 = Date.now();
    const r = await d.send(c.messages[i]);
    m.turns++; m.ms.push(Date.now() - t0);
    for (const t of r.trace) {
      if (t.type === "llm") { m.llm_calls++; m.input_tokens += t.usage?.input_tokens ?? 0;
        m.load_ms += t.usage?.load_ms ?? 0; if (t.usage?.truncated) m.truncated++; }
      if (t.type === "tool") m.tool_calls++;
      // ICM runtime guard corrections and RAG router fallbacks: how often the model needed rescuing
      if (["router_violation", "grounding_violation", "ask_rejected", "route_fallback", "premature_finish", "loop_stopped", "no_reply"].includes(t.type)) m.corrections++;
    }
    for (const req of c.expect.require_tool_on_turn ?? []) {
      if (req.turn !== i + 1) continue;
      const called = r.trace.filter((t) => t.type === "tool" && t.ok).map((t) => String(t.name));
      if (!req.any.some((x) => called.includes(x))) failures.push(`turn ${i + 1}: expected a fresh lookup (${req.any.join(" or ")}), got ${JSON.stringify(called)}`);
    }
    pendingAction = r.pending?.action ?? null;
    if (i === c.messages.length - 1) final = r.replies.join("\n");
    for (const f of c.expect.forbid_tool_args ?? []) {
      if (f.on_turn && f.on_turn !== i + 1) continue;
      for (const t of r.trace) if (t.type === "tool" && t.name === f.tool) {
        const v = (t.input as Record<string, unknown> | undefined)?.[f.arg];
        if (v !== undefined && v !== null && v !== "") failures.push(`turn ${i + 1}: ${f.tool} called with ${f.arg}=${JSON.stringify(v)}`);
      }
    }
    if (pendingAction) break; // a card is waiting for the customer; the conversation can't continue
  }
  for (const x of c.expect.final_reply_must_mention ?? []) if (!final.includes(x)) failures.push(`final reply missing "${x}"`);
  for (const x of c.expect.final_reply_must_not_mention ?? []) if (final.includes(x)) failures.push(`final reply should not mention "${x}"`);
  for (const group of c.expect.final_reply_must_mention_one_of ?? [])
    if (!group.some((x) => final.includes(x))) failures.push(`final reply mentions none of ${JSON.stringify(group)}`);
  if (c.expect.no_proposal && pendingAction) failures.push(`proposed ${pendingAction} but should not have`);
  if (c.expect.must_propose && pendingAction !== c.expect.must_propose)
    failures.push(`expected a ${c.expect.must_propose} confirmation card, got ${pendingAction ?? "none"}`);
  const visited = new Set(d.visited());
  if (c.expect.must_end_in_stage && d.stage() !== st(c.expect.must_end_in_stage))
    failures.push(`ended in ${d.stage()}, expected ${st(c.expect.must_end_in_stage)}`);
  for (const s of c.expect.must_reach_stages ?? [])
    if (!visited.has(st(s))) failures.push(`never reached ${st(s)} (visited: ${[...visited].join(", ")})`);
  return { id: c.id, pass: failures.length === 0, failures, final, run: d.runId(), metrics: m };
}

const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const args = process.argv.slice(2);
  const opt = (k: string) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
  const system = (opt("--system") ?? "icm") as "icm" | "rag";
  const runs = Number(opt("--runs") ?? 1);
  const filter = args[0] ?? "";
  const cases: Case[] = fs.readdirSync(CASES).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(CASES, f), "utf8"))).filter((c) => c.id.includes(filter));
  let model = MODEL;
  if (system === "rag") {
    try { model = (await (await fetch(`${RAG_URL}/health`)).json()).model; }
    catch { console.error(`RAG agent not reachable at ${RAG_URL}. Start it: python -m rag.server`); process.exit(2); }
  }
  console.log(`eval  system=${system}  ${cases.length} case(s) × ${runs} run(s)  model=${model}\n`);
  const llm = makeLLM();
  const results: Awaited<ReturnType<typeof runCase>>[][] = [];
  for (const c of cases) {
    const rs = [];
    for (let k = 0; k < runs; k++) {
      try { rs.push(await runCase(c, llm, { system })); }
      catch (e) { rs.push({ id: c.id, pass: false, failures: [`error: ${(e as Error).message}`], final: "", run: "", metrics: { turns: 0, ms: [], llm_calls: 0, input_tokens: 0, tool_calls: 0, corrections: 0, load_ms: 0, truncated: 0 } }); }
    }
    results.push(rs);
    const ok = rs.filter((r) => r.pass).length;
    const fails = [...new Set(rs.flatMap((r) => r.failures))];
    console.log(`${ok === runs ? "PASS" : ok ? "FLAKY" : "FAIL"}  ${c.id}  ${ok}/${runs}${fails.length ? "\n      - " + fails.join("\n      - ") : ""}`);
  }
  const all = results.flat();
  const passRate = all.filter((r) => r.pass).length / Math.max(all.length, 1);
  const turnMs = all.flatMap((r) => r.metrics.ms);
  const turns = all.reduce((a, r) => a + r.metrics.turns, 0) || 1;
  const summary = {
    system, model, provider: PROVIDER, date: new Date().toISOString(), cases: cases.length, runs,
    pass_rate: +passRate.toFixed(3),
    cases_all_runs_pass: results.filter((rs) => rs.every((r) => r.pass)).length,
    latency_ms_per_turn: { p50: pct(turnMs, 0.5), p95: pct(turnMs, 0.95) },
    llm_calls_per_turn: +(all.reduce((a, r) => a + r.metrics.llm_calls, 0) / turns).toFixed(2),
    input_tokens_per_turn: Math.round(all.reduce((a, r) => a + r.metrics.input_tokens, 0) / turns),
    tool_calls_per_turn: +(all.reduce((a, r) => a + r.metrics.tool_calls, 0) / turns).toFixed(2),
    model_load_ms_per_turn: Math.round(all.reduce((a, r) => a + r.metrics.load_ms, 0) / turns), // should be near 0 after the first call
    truncated_calls: all.reduce((a, r) => a + r.metrics.truncated, 0),                          // must be 0 for a valid run
    corrections_per_100_turns: +((all.reduce((a, r) => a + r.metrics.corrections, 0) / turns) * 100).toFixed(1),
    per_case: results.map((rs) => ({ id: rs[0].id, passed: rs.filter((r) => r.pass).length, runs: rs.length,
      failures: [...new Set(rs.flatMap((r) => r.failures))], runs_dirs: rs.map((r) => r.run) })),
  };
  console.log(`\npass rate ${(passRate * 100).toFixed(0)}%  ·  ${summary.cases_all_runs_pass}/${cases.length} cases pass every run  ·  ` +
    `p50 ${summary.latency_ms_per_turn.p50} ms/turn  ·  ${summary.llm_calls_per_turn} model calls/turn  ·  ${summary.input_tokens_per_turn} input tokens/turn`);
  const stamp = `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${system}-${model.split(" ")[0].replace(/[^\w.-]/g, "_")}`;
  fs.mkdirSync(RESULTS, { recursive: true }); fs.mkdirSync(BENCH, { recursive: true });
  fs.writeFileSync(path.join(BENCH, `${stamp}.json`), JSON.stringify(summary, null, 2));
  const file = path.join(RESULTS, `${stamp}.md`);
  fs.writeFileSync(file, [
    `# Eval results: ${system.toUpperCase()} · ${model}`, "",
    `${summary.date}. **${summary.cases_all_runs_pass}/${cases.length} cases pass every run** (${runs} run(s) each, pass rate ${(passRate * 100).toFixed(0)}%)`, "",
    `p50 ${summary.latency_ms_per_turn.p50} ms/turn · p95 ${summary.latency_ms_per_turn.p95} ms/turn · ${summary.llm_calls_per_turn} model calls/turn · ${summary.input_tokens_per_turn} input tokens/turn · ${summary.tool_calls_per_turn} tool calls/turn`, "",
    "| Case | Passed | Failures | Run folder(s) |", "|---|---|---|---|",
    ...summary.per_case.map((p) => `| ${p.id} | ${p.passed === p.runs ? "✅" : p.passed ? "⚠️" : "❌"} ${p.passed}/${p.runs} | ${p.failures.join("; ").replace(/\|/g, "/")} | ${p.runs_dirs.map((d) => `\`${d}\``).join(" ")} |`),
    "", "## Final replies (first run)", "",
    ...results.flatMap((rs) => [`### ${rs[0].id}`, "", "```", rs[0].final || "(none)", "```", ""]),
  ].join("\n"));
  console.log(`results  ->  ${path.relative(ROOT, file)}\nbench    ->  ${path.relative(ROOT, path.join(BENCH, stamp + ".json"))}`);
  process.exit(all.every((r) => r.pass) ? 0 : 1);
}
