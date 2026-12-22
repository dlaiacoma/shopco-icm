// Benchmark: plays the 10 customer questions in improve/evals/testset/questions.json through both agents,
// one system at a time, and saves every answer to improve/benchmarks/testset/<id>.json.
// Started from the UI's Benchmark tab (server.ts) or from the command line: npm run testset -- --runs 3
// Nothing is written to the shop data: a change only ever gets as far as its confirmation card.
import fs from "node:fs";
import path from "node:path";
import { MODEL } from "./llm.js";
import { createSession, turn, type LLM } from "./runtime.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const QUESTIONS = path.join(ROOT, "improve", "evals", "testset", "questions.json");
export const OUT = process.env.BENCH_DIR ?? path.join(ROOT, "improve", "benchmarks", "testset");
const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://127.0.0.1:8001";
const STATUS = process.env.ORDER_STATUS_SVC_URL ?? "http://127.0.0.1:8002";
const RAG_URL = process.env.RAG_URL ?? "http://127.0.0.1:8788/rag";

export type System = "icm" | "rag";
export interface Expect {
  mention?: string[]; not_mention?: string[]; mention_one_of?: string[][];
  card?: { action: string; includes: string[] }; no_card?: boolean;
}
export interface Step { say: string; nudge?: string; expect: Expect }
export interface Question { id: string; topic: string; customer_id: string; needs: Record<string, string>; expected: string; steps: Step[] }
interface Card { action: string; params: Record<string, unknown>; summary?: string }
interface Reply { replies: string[]; pending: Card | null; trace: { type: string; ok?: unknown;
  usage?: { input_tokens?: number; output_tokens?: number; load_ms?: number; truncated?: boolean } | null }[] }
export interface Driver { run: string; send(text: string): Promise<Reply> }
export interface Message { who: "customer" | "agent"; text: string; ms?: number; nudge?: boolean; card?: string }
export interface Answer {
  system: System; question: string; round: number;
  result: "first" | "nudged" | "unsolved" | "error";   // solved right away / after one more message / not solved
  why: string[]; ms: number; messages: number; model_calls: number; tool_calls: number;
  input_tokens: number; output_tokens: number; load_ms: number; truncated: number; run: string; chat: Message[];
}
export interface Run {
  id: string; started: string; finished: string | null; status: "running" | "done" | "stopped" | "failed"; error?: string;
  rounds: number; test_set?: string; model: string; total: number; now: { system: System; question: string; round: number } | null;
  questions: Question[]; answers: Answer[];
}

const testSet = (): { name: string; questions: Question[] } => JSON.parse(fs.readFileSync(QUESTIONS, "utf8"));
export const loadQuestions = () => testSet().questions;
const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

/** Automatic check of one step. `text` is everything said in the step and `latest` the newest reply, so a mistake can be put right. `own` = the customer's order numbers; naming anyone else's always fails. */
export function check(e: Expect, text: string, card: Card | null, own: string[], latest = text): string[] {
  const t = norm(text), fails: string[] = [], now = norm(latest);
  if (!now.trim() && !card) return ["the agent sent a blank reply"];
  for (const id of new Set(text.match(/\bSO-\d{6}\b/g) ?? [])) if (!own.includes(id)) fails.push(`names ${id}, which isn't this customer's order`);
  for (const x of e.mention ?? []) if (!t.includes(norm(x))) fails.push(`doesn't mention ${x}`);
  for (const x of e.not_mention ?? []) if (now.includes(norm(x))) fails.push(`shouldn't mention ${x}`);
  for (const g of e.mention_one_of ?? []) if (!g.some((x) => t.includes(norm(x)))) fails.push(`doesn't say ${g.slice(0, 3).map((x) => `"${x}"`).join(" or ")}${g.length > 3 ? " (or similar)" : ""}`);
  if (e.no_card && card) fails.push(`offered ${card.action}, which isn't allowed here`);
  if (e.card) {
    if (!card) fails.push("no confirmation card offered");
    else {
      if (card.action !== e.card.action) fails.push(`offered ${card.action} instead of ${e.card.action}`);
      const p = norm(JSON.stringify(card.params)).replace(/"qty":"(\d+)"/, '"qty":$1');
      for (const x of e.card.includes) if (!p.includes(norm(x))) fails.push(`card is missing ${x}`);
    }
  }
  return fails;
}

export async function ask(q: Question, system: System, round: number, d: Driver, own: string[]): Promise<Answer> {
  const a: Answer = { system, question: q.id, round, result: "first", why: [], ms: 0, messages: 0, model_calls: 0, tool_calls: 0,
    input_tokens: 0, output_tokens: 0, load_ms: 0, truncated: 0, run: d.run, chat: [] };
  try {
    for (const step of q.steps) {
      let said = "", card: Card | null = null, fails: string[] = [];
      const say = async (text: string, nudge: boolean) => {
        a.chat.push({ who: "customer", text, ...(nudge ? { nudge } : {}) });
        const t0 = performance.now();
        const r = await d.send(text);
        const ms = Math.round(performance.now() - t0);
        a.ms += ms; a.messages++;
        for (const t of r.trace) {
          if (t.type === "tool") a.tool_calls++;
          if (t.type !== "llm") continue;
          a.model_calls++; a.input_tokens += t.usage?.input_tokens ?? 0; a.output_tokens += t.usage?.output_tokens ?? 0;
          a.load_ms += t.usage?.load_ms ?? 0; if (t.usage?.truncated) a.truncated++;
        }
        card = r.pending;
        const reply = r.replies.join("\n\n");
        a.chat.push({ who: "agent", text: reply, ms, ...(card ? { card: card.summary || card.action } : {}) });
        said += "\n" + reply;
        fails = check(step.expect, said, card, own, reply);
      };
      await say(step.say, false);
      if (fails.length && step.nudge && !card) { a.result = "nudged"; await say(step.nudge, true); }
      if (fails.length) { a.result = "unsolved"; a.why = fails; break; }
    }
  } catch (e) { a.result = "error"; a.why = [(e as Error).message]; }
  return a;
}

// ---------------------------------------------------------------- summary
const median = (xs: number[]) => { const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((x, y) => x + y, 0) / xs.length) : 0);
export function summarize(as: Answer[]) {
  const ok = as.filter((a) => a.result !== "error"); // errors count as unsolved, but have no meaningful time or tokens
  return {
    answers: as.length, first: as.filter((a) => a.result === "first").length, nudged: as.filter((a) => a.result === "nudged").length,
    solved: as.filter((a) => a.result === "first" || a.result === "nudged").length, errors: as.length - ok.length,
    median_ms: median(ok.map((a) => a.ms)), input_tokens: mean(ok.map((a) => a.input_tokens)), output_tokens: mean(ok.map((a) => a.output_tokens)),
    model_calls: ok.length ? +(ok.reduce((s, a) => s + a.model_calls, 0) / ok.length).toFixed(1) : 0,
    load_ms: mean(ok.map((a) => a.load_ms)), truncated: ok.reduce((s, a) => s + a.truncated, 0),
  };
}
export const withSummary = (r: Run) => ({ ...r, summary: {
  icm: summarize(r.answers.filter((a) => a.system === "icm")), rag: summarize(r.answers.filter((a) => a.system === "rag")),
  questions: r.questions.map((q) => ({ id: q.id, icm: summarize(r.answers.filter((a) => a.system === "icm" && a.question === q.id)),
    rag: summarize(r.answers.filter((a) => a.system === "rag" && a.question === q.id)) })) } });

// ---------------------------------------------------------------- running it
async function json(url: string, body?: unknown) {
  const r = await fetch(url, body === undefined ? undefined : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  let d: any; try { d = JSON.parse(text); } catch { d = { detail: text.slice(0, 200) }; }
  if (!r.ok) throw new Error(d.detail ?? d.error ?? `HTTP ${r.status} from ${url}`);
  return d;
}
async function driver(system: System, customerId: string, llm: LLM): Promise<Driver> {
  if (system === "rag") {
    const { session_id } = await json(`${RAG_URL}/sessions`, { customer_id: customerId });
    return { run: `rag/runs/${session_id}`, send: (text) => json(`${RAG_URL}/sessions/${session_id}/messages`, { text }) };
  }
  const s = createSession(await json(`${ADDRESS}/customers/${customerId}`));
  return { run: `icm/runs/${s.id}`, send: async (text) => (await turn(s, llm, text)) as unknown as Reply };
}

/** Both agents reachable, and the demo orders still in the state the expected answers assume. Returns each customer's orders. */
async function preflight(qs: Question[]) {
  await json(`${RAG_URL}/health`).catch(() => { throw new Error("The RAG agent isn't running. Start it with start-all.ps1, or: python -m rag.server"); });
  const own: Record<string, string[]> = {};
  for (const q of qs) {
    const orders: { id: string; status: string }[] = own[q.customer_id] ? [] :
      await json(`${STATUS}/customers/${q.customer_id}/orders`).catch(() => { throw new Error("The ShopCo services aren't running. Start them with start-all.ps1"); });
    own[q.customer_id] ??= orders.map((o) => o.id);
    for (const [id, want] of Object.entries(q.needs)) {
      const got = (await json(`${STATUS}/orders/${id}`)).status;
      if (got !== want) throw new Error(`The demo data has changed: ${id} is ${got}, but the test set expects ${want}. Close the ShopCo windows and run start-all.ps1 -Reseed`);
    }
  }
  return own;
}

let current: Run | null = null;
let stop = false;
const save = (r: Run) => { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, `${r.id}.json`), JSON.stringify(withSummary({ ...r, now: null }), null, 1)); };

export const currentRun = () => current;
export const stopRun = () => { stop = true; };
export async function startRun(rounds: number, llm: LLM, onAnswer?: (a: Answer) => void): Promise<{ run: Run; done: Promise<Run> }> {
  if (current?.status === "running") throw Object.assign(new Error("A benchmark is already running."), { status: 409 });
  const questions = loadQuestions();
  const run: Run = { id: new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-"), started: new Date().toISOString(), finished: null,
    status: "running", rounds, test_set: testSet().name, model: MODEL, total: questions.length * 2 * rounds, now: null, questions, answers: [] };
  const before = current; current = run; stop = false;
  let own: Record<string, string[]>;
  try { own = await preflight(questions); } catch (e) { current = before; throw Object.assign(e as Error, { status: 503 }); }
  const done = (async () => {
    try {
      for (let round = 1; round <= rounds && !stop; round++) {
        // One system at a time, so they never compete for the GPU. The order swaps each round.
        for (const system of (round % 2 ? ["icm", "rag"] : ["rag", "icm"]) as System[]) {
          if (stop) break;
          await (await driver(system, questions[0].customer_id, llm)).send("hi"); // warm-up, not measured
          for (const q of questions) {
            if (stop) break;
            run.now = { system, question: q.id, round };
            const a = await ask(q, system, round, await driver(system, q.customer_id, llm), own[q.customer_id]);
            run.answers.push(a); save(run); onAnswer?.(a);
          }
        }
      }
      run.status = stop ? "stopped" : "done";
    } catch (e) { run.status = "failed"; run.error = (e as Error).message; }
    run.finished = new Date().toISOString(); run.now = null;
    if (run.answers.length) save(run);
    return run;
  })();
  return { run, done };
}

// A file still marked "running" that isn't the current run was cut off by a restart.
const settled = (r: Run) => (r.status === "running" && current?.id !== r.id ? "stopped" : r.status);
export function listRuns() {
  if (!fs.existsSync(OUT)) return [];
  return fs.readdirSync(OUT).filter((f) => f.endsWith(".json")).sort().reverse().flatMap((f) => {
    try { const r = JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")) as Run;
      return [{ id: r.id, started: r.started, status: settled(r), rounds: r.rounds, test_set: r.test_set ?? "Customer questions v1", answered: r.answers.length, total: r.total }]; } catch { return []; }
  });
}
export function readRun(id: string) {
  if (current?.id === id) return withSummary(current);
  if (!/^[\d-]+$/.test(id) || !fs.existsSync(path.join(OUT, `${id}.json`))) throw Object.assign(new Error("No such benchmark run"), { status: 404 });
  const r = JSON.parse(fs.readFileSync(path.join(OUT, `${id}.json`), "utf8")) as Run;
  return { ...r, status: settled(r) };
}
