// ICM runtime: one agent, one stage at a time. The stage contract decides context, tools, actions and exits.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { ICM_ROOT, LoadedFile, approxTokens, layer0, layer1, loadInputs, loadStage, stageIds } from "./icm.js";
import { Role, byName, checkProposal, loadRole, runAction, runTool } from "./tools.js";

type Block = Anthropic.ContentBlockParam;
interface Msg { role: "user" | "assistant"; content: Block[]; stage: string; event?: boolean }

export interface Proposal {
  id: string; action: string; params: Record<string, unknown>; summary: string; stage: string;
  status: "pending" | "confirmed" | "declined" | "failed"; result?: unknown; created: string;
}
export interface TraceEvent { t: string; type: string; [k: string]: unknown }
export interface Customer { id: string; first_name: string; last_name: string; tier: string; email: string }

export interface Session {
  id: string; customer: Customer; role: Role; stage: string; runDir: string;
  messages: Msg[]; visit: number; completed: { stage: string; at: string }[];
  proposals: Proposal[]; trace: TraceEvent[]; lastContext: LoadedFile[]; loggedStage?: string;
  guards: boolean;               // CR-0004/0005 runtime guards (off only to replay historical behavior)
  visitLookups: Set<string>;     // read tools that succeeded in the current stage visit (CR-0005)
  answeredInSingleTurn?: boolean; // a single-turn stage has answered; the next question re-routes (CR-0005)
}

export interface TurnResult {
  replies: string[]; stage: string; pending: Proposal | null; trace: TraceEvent[];
  context: { layer: string; file: string; scope: string; tokens: number; missing?: boolean }[];
  completed: Session["completed"];
}

export type LLM = (req: { system: string; messages: Anthropic.MessageParam[]; tools: Anthropic.Tool[]; toolChoice?: "any" })
  => Promise<{ content: Anthropic.ContentBlock[]; usage?: { input_tokens: number; output_tokens: number; load_ms?: number; truncated?: boolean } }>;

const sessions = new Map<string, Session>();
const stageKey = (s: Session) => `${s.stage}#${s.visit}`;
export const getSession = (id: string) => sessions.get(id);
const now = () => new Date().toISOString();

export function createSession(customer: Customer, roleName = "digital-assistant", opts: { guards?: boolean } = {}): Session {
  const id = `${new Date().toISOString().slice(0, 10)}-${customer.id}-${crypto.randomBytes(3).toString("hex")}`;
  const runDir = path.join(ICM_ROOT, "runs", id);
  fs.mkdirSync(runDir, { recursive: true });
  const s: Session = { id, customer, role: loadRole(roleName), stage: "00-intake", runDir, messages: [], visit: 0,
    completed: [], proposals: [], trace: [], lastContext: [], visitLookups: new Set(),
    guards: opts.guards ?? true };
  sessions.set(id, s);
  persist(s);
  return s;
}

// ------------------------------------------------------------------ context assembly
function buildSystem(s: Session) {
  const stage = loadStage(s.stage);
  const files = loadInputs(stage, s.runDir);
  const pending = s.proposals.find((p) => p.status === "pending");
  const sessionBlock = [
    `customer_id: ${s.customer.id} (signed in, verified)`,
    `customer_name: ${s.customer.first_name} ${s.customer.last_name}`,
    `tier: ${s.customer.tier}`,
    `today: ${new Date().toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" })}`,
    `run: runs/${s.id}`,
    `current_stage: ${s.stage}`,
    `completed_stages: ${s.completed.map((c) => c.stage).join(", ") || "(none)"}`,
    `pending_action: ${pending ? `${pending.id} ${pending.action} (waiting for the customer to click Confirm or Decline)` : "none"}`,
    `role: ${s.role.role}`,
  ].join("\n");
  const L0 = layer0(), L1 = layer1();
  const system = [
    `<layer0 file="CLAUDE.md">\n${L0}\n</layer0>`,
    `<layer1 file="CONTEXT.md">\n${L1}\n</layer1>`,
    `<session>\n${sessionBlock}\n</session>`,
    `<layer2 file="stages/${s.stage}/CONTEXT.md">\n${stage.raw}\n</layer2>`,
    ...files.map((f) => `<${f.layer.toLowerCase()} file="${f.file}" scope="${f.scope}">\n${f.text}\n</${f.layer.toLowerCase()}>`),
  ].join("\n\n");
  const ctx: LoadedFile[] = [
    { layer: "L0", file: "CLAUDE.md", scope: "all", text: "", tokens: approxTokens(L0) },
    { layer: "L1", file: "CONTEXT.md", scope: "all", text: "", tokens: approxTokens(L1) },
    { layer: "L2", file: `stages/${s.stage}/CONTEXT.md`, scope: "all", text: "", tokens: approxTokens(stage.raw) },
    ...files,
  ];
  return { stage, system, ctx };
}

function buildTools(s: Session, stage: ReturnType<typeof loadStage>): Anthropic.Tool[] {
  const tools: Anthropic.Tool[] = stage.tools
    .filter((t) => s.role.tools.includes(t) && byName.get(t)?.kind === "tool")
    .map((t) => {
      const e = byName.get(t)!;
      return { name: t, description: `${e.description}\n[${e.method} ${e.path} · ${e.service} service]`.trim(),
        input_schema: e.input_schema as Anthropic.Tool.InputSchema };
    });
  const actions = stage.actions.filter((a) => s.role.actions.includes(a));
  if (actions.length) {
    tools.push({
      name: "propose_action",
      description: "Show the customer a confirmation card for a change. Nothing changes unless they click Confirm. " +
        "After calling this, stop and wait: the result arrives as an [EVENT] message. Params by action:\n" +
        actions.map((a) => `- ${a}: ${JSON.stringify(byName.get(a)!.input_schema.properties)} required=${JSON.stringify(byName.get(a)!.input_schema.required)}`).join("\n"),
      input_schema: { type: "object", required: ["action", "params", "summary"], properties: {
        action: { type: "string", enum: actions },
        params: { type: "object", description: "Parameters for the action, exactly as listed above." },
        summary: { type: "string", description: "One customer-facing line describing the change, shown on the card." },
      } },
    });
  }
  if (stage.mode === "router") {
    tools.push({
      name: "ask_customer",
      description: "Reply to the customer WITHOUT routing. Only for: a message with no request (\"hi\"), an out-of-scope request (CLAUDE.md rule 6), " +
        "or a request too vague to route (\"I have a problem\"). Any message about an order, delivery, tracking, cancelling, changes or addresses " +
        "must be routed with complete_stage instead.",
      input_schema: { type: "object", required: ["reason", "text"], properties: {
        reason: { type: "string", enum: ["no_request", "out_of_scope", "too_vague_to_route"] },
        text: { type: "string", description: "The message to the customer." },
      } },
    });
  }
  tools.push({
    name: "complete_stage",
    description: `Finish stage ${s.stage}: save its output and move to the next stage. Allowed next stages: ${stage.next.join(", ")}.`,
    input_schema: { type: "object", required: ["output", "next_stage"], properties: {
      output: { type: "object", description: "The stage output, in the format given in the stage's Outputs table." },
      next_stage: { type: "string", enum: stage.next },
    } },
  });
  return tools;
}

/** ICM context isolation: tool traffic from earlier stages is dropped; only the dialogue text carries forward. */
function compact(s: Session): Anthropic.MessageParam[] {
  const out: Anthropic.MessageParam[] = [];
  for (const m of s.messages) {
    let content = m.stage === stageKey(s) ? m.content : m.content.filter((b) => b.type === "text");
    if (!content.length) continue;
    const prev = out[out.length - 1];
    if (prev && prev.role === m.role) {
      // tool_result blocks must lead a user message; merge carefully
      const prevBlocks = prev.content as Block[];
      prev.content = m.role === "user"
        ? [...prevBlocks.filter((b) => b.type === "tool_result"), ...content.filter((b) => b.type === "tool_result"),
           ...prevBlocks.filter((b) => b.type !== "tool_result"), ...content.filter((b) => b.type !== "tool_result")]
        : [...prevBlocks, ...content];
    } else {
      out.push({ role: m.role, content: [...content] });
    }
  }
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

// ------------------------------------------------------------------ the loop
export async function turn(s: Session, llm: LLM, userText: string, opts: { event?: boolean } = {}): Promise<TurnResult> {
  const trace: TraceEvent[] = [];
  const replies: string[] = [];
  const log = (type: string, data: Record<string, unknown> = {}, persistOnly: Record<string, unknown> = {}) => {
    const ev = { t: now(), type, ...data };
    trace.push(ev); s.trace.push(ev);
    appendJsonl(s, "trace.jsonl", { ...ev, stage: s.stage, ...persistOnly }); // durable trace for triage/evals
  };
  // CR-0005: a single-turn stage that already answered hands the next question back to intake for fresh routing.
  if (!opts.event && s.guards && s.answeredInSingleTurn && loadStage(s.stage).mode === "single-turn") {
    const from = s.stage;
    if (!fs.existsSync(path.join(s.runDir, from, "output.json"))) writeOutput(s, from, { auto_closed: true });
    s.completed.push({ stage: from, at: now() });
    s.stage = "00-intake"; s.visit++; s.visitLookups = new Set();
    log("auto_close", { from, to: "00-intake" });
  }
  s.answeredInSingleTurn = false;
  s.messages.push({ role: "user", content: [{ type: "text", text: userText }], stage: stageKey(s), event: opts.event });
  appendTranscript(s, opts.event ? "event" : "customer", userText);
  log(opts.event ? "event" : "user", { text: userText });
  const retried = { router: false, grounding: false };
  // Router enforcement applies to a fresh customer message that starts in the router. Returning to intake
  // mid-turn after a pipeline finishes ("Anything else?") is a normal close, not a skipped route.
  // CR-0009: `answered` = the customer has a reply based on lookups they made this visit. `done` = single-turn stages finished this turn.
  let answered = false;
  let earlyFinishes = 0;
  const done = new Set<string>();
  let routerEnforced = s.guards && !opts.event && loadStage(s.stage).mode === "router";
  const correct = (kind: "router" | "grounding", note: string) => {
    retried[kind] = true;
    s.messages.push({ role: "user", content: [{ type: "text", text: `[RUNTIME CHECK] ${note}` }], stage: stageKey(s), event: true });
  };

  for (let step = 0; step < s.role.max_steps_per_turn; step++) {
    const { stage, system, ctx } = buildSystem(s);
    s.lastContext = ctx;
    if (stage.id !== s.loggedStage) {
      log("context", { stage: stage.id, title: stage.title,
        files: ctx.map(({ layer, file, scope, tokens, missing }) => ({ layer, file, scope, tokens, missing })),
        total_tokens: ctx.reduce((a, f) => a + f.tokens, 0),
        tools: stage.tools, actions: stage.actions });
      s.loggedStage = stage.id;
    }
    const tools = buildTools(s, stage);
    const res = await llm({ system, messages: compact(s), tools, toolChoice: stage.mode === "router" ? "any" : undefined });
    log("llm", { step, usage: res.usage });
    s.messages.push({ role: "assistant", content: res.content as Block[], stage: stageKey(s) });
    const uses = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const texts = res.content.filter((b): b is Anthropic.TextBlock => b.type === "text" && !!b.text.trim()).map((b) => b.text.trim());

    // CR-0004: a router may not chat. It must route (complete_stage) or explain why not (ask_customer).
    if (!uses.length && stage.mode === "router" && routerEnforced && !retried.router) {
      log("router_violation", { text: texts.join(" ").slice(0, 300) });
      correct("router", "This is a router stage. Do not reply in plain text. Call complete_stage to route the request " +
        "(put any order number in order_id and the customer's description in order_hint), or call ask_customer if the " +
        "message truly has no routable request.");
      continue;
    }
    // CR-0005: facts come from tools. A text-only answer needs a successful lookup in this stage visit.
    if (!uses.length && s.guards && stage.requiredLookups.length && !stage.requiredLookups.some((t) => s.visitLookups.has(t))
        && !retried.grounding) {
      log("grounding_violation", { text: texts.join(" ").slice(0, 300), required: stage.requiredLookups });
      correct("grounding", `Don't answer from memory or earlier messages. Call ${stage.requiredLookups.join(" or ")} ` +
        "now for this question, then answer from the result.");
      continue;
    }
    // CR-0009: lookups called in this same response haven't been seen by the model yet, so only earlier ones count.
    const seenLookups = new Set(s.visitLookups);
    const callsLookup = uses.some((u) => stage.tools.includes(u.name));
    if (texts.length && !callsLookup && (!stage.requiredLookups.length || stage.requiredLookups.some((t) => seenLookups.has(t)))) answered = true;
    for (const t of texts) {
      replies.push(t);
      appendTranscript(s, "assistant", t);
      log("reply", { text: t });
    }
    if (!uses.length) {
      if (stage.mode === "single-turn") s.answeredInSingleTurn = true;
      break;
    }

    const results: Block[] = [];
    const stageAtCall = s.stage;
    const keyAtCall = stageKey(s);
    let nextStage: string | null = null, proposed = false, asked = false;
    for (const u of uses) {
      const input = (u.input ?? {}) as Record<string, unknown>;
      let result: unknown;
      if (u.name === "complete_stage") {
        const next = String(input.next_stage);
        const unseen = callsLookup && stage.requiredLookups.length > 0 && !stage.requiredLookups.some((t) => seenLookups.has(t));
        const unanswered = stage.mode === "single-turn" && next === "00-intake" && !answered;
        if (!stage.next.includes(next)) result = { error: `next_stage must be one of ${stage.next.join(", ")}` };
        else if (s.guards && (unseen || unanswered)) {
          earlyFinishes++;
          log("premature_finish", { reason: unseen ? "lookup_not_read" : "customer_not_answered", text: JSON.stringify(input.output ?? {}).slice(0, 200) });
          result = { error: "Not finished yet, and this output was NOT saved. " +
            (callsLookup ? "You called complete_stage before reading the lookup results in this message. Use those results, not guesses. " : "") +
            (stage.mode === "single-turn" ? "Now answer the customer's question in plain text from the lookup results." : "Continue the stage from those results.") };
        }
        else {
          writeOutput(s, stageAtCall, input.output);
          s.completed.push({ stage: stageAtCall, at: now() });
          nextStage = next;
          if (stage.mode === "single-turn") done.add(stageAtCall);
          log("complete_stage", { from: stageAtCall, to: next, output: input.output });
          result = { ok: true, saved: `runs/${s.id}/${stageAtCall}/output.json`, now_in_stage: next,
            note: "The next stage's contract and inputs are now loaded. Continue there." };
        }
      } else if (u.name === "ask_customer" && stage.mode === "router") {
        const reason = String(input.reason ?? "");
        const text = String(input.text ?? "").trim();
        // Deterministic backstop: anything that names an order or an order-related task must be routed.
        const routable = s.guards && /\bSO-\d{6}\b/i.test(userText) ||
          /\b(order|orders|where|track|tracking|status|cancel|deliver|delivery|arriv|ship|shipped|package|address|moved|quantity|change)\b/i.test(userText);
        if (!text) result = { error: "text is required" };
        else if (routable && reason !== "out_of_scope") {
          result = { error: "This message is about an order or address, so it must be routed with complete_stage " +
            "(order number in order_id, the customer's description in order_hint). Do not ask the customer first." };
          log("ask_rejected", { reason, text: text.slice(0, 200) });
        } else {
          replies.push(text); appendTranscript(s, "assistant", text); log("reply", { text, via: "ask_customer", reason });
          result = { ok: true, note: "Sent. Wait for the customer's reply." };
          asked = true;
        }
      } else if (u.name === "propose_action") {
        result = await propose(s, stage, input, log);
        proposed = !(result as { error?: string }).error;
      } else if (!stage.tools.includes(u.name) || !s.role.tools.includes(u.name)) {
        result = { error: `Tool ${u.name} is not allowed in stage ${stage.id}` };
        log("tool_denied", { name: u.name });
      } else {
        const t0 = Date.now();
        result = await runTool(u.name, input, { customerId: s.customer.id });
        if (!(result as { error?: unknown })?.error) s.visitLookups.add(u.name);
        log("tool", { name: u.name, input, ms: Date.now() - t0,
          ok: !(result as { error?: unknown })?.error, preview: JSON.stringify(result).slice(0, 300) },
          { result: JSON.stringify(result).slice(0, 8000) });
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(result).slice(0, 8000) });
    }
    s.messages.push({ role: "user", content: results, stage: keyAtCall });
    // CR-0009: going back into a single-turn stage that already finished this turn is a loop, so end the turn instead.
    if (s.guards && nextStage && done.has(nextStage)) {
      log("loop_stopped", { at: nextStage });
      s.stage = "00-intake"; s.visit++; s.visitLookups = new Set();
      break;
    }
    if (nextStage) { s.stage = nextStage; s.visit++; s.visitLookups = new Set(); answered = false; routerEnforced = false; }
    if (earlyFinishes >= 3) break; // it isn't going to answer: stop here and send the fallback
    if (proposed || asked) break; // wait for the human click / the customer's answer
  }
  const pending = s.proposals.find((p) => p.status === "pending") ?? null;
  // CR-0009: the customer never gets a blank reply, whatever went wrong above.
  if (s.guards && !replies.length && !pending) {
    const text = "Sorry, I couldn't finish looking into that. Could you ask me again, with the order number if you have it? " +
      "You can also reach Customer Care at 1-800-555-0199.";
    log("no_reply", { text });
    replies.push(text); appendTranscript(s, "assistant", text); log("reply", { text, via: "fallback" });
    s.messages.push({ role: "assistant", content: [{ type: "text", text }], stage: stageKey(s) });
  }
  persist(s);
  return { replies, stage: s.stage, pending, trace, completed: s.completed,
    context: s.lastContext.map(({ layer, file, scope, tokens, missing }) => ({ layer, file, scope, tokens, missing })) };
}

async function propose(s: Session, stage: ReturnType<typeof loadStage>, input: Record<string, unknown>,
  log: (t: string, d?: Record<string, unknown>) => void) {
  const action = String(input.action);
  if (!stage.actions.includes(action) || !s.role.actions.includes(action))
    return { error: `Action ${action} is not allowed in stage ${stage.id}` };
  if (s.proposals.some((p) => p.status === "pending"))
    return { error: "Another action is already waiting for the customer." };
  const params = (input.params ?? {}) as Record<string, unknown>;
  const problem = await checkProposal(action, params, { customerId: s.customer.id });
  if (problem) { log("proposal_rejected", { action, problem }); return { error: problem }; }
  const p: Proposal = { id: `a${s.proposals.length + 1}`, action, params, summary: String(input.summary ?? ""),
    stage: stage.id, status: "pending", created: now() };
  s.proposals.push(p);
  log("proposal", { id: p.id, action, params, summary: p.summary });
  appendJsonl(s, "actions.jsonl", { ...p });
  return { ok: true, proposal_id: p.id, note: "The card is shown. Stop now and wait for the [EVENT] with the outcome." };
}

/** Called only from the HTTP route behind the human's Confirm/Decline click. */
export async function resolveAction(s: Session, llm: LLM, id: string, decision: "confirm" | "decline") {
  const p = s.proposals.find((x) => x.id === id && x.status === "pending");
  if (!p) throw new Error(`No pending action ${id}`);
  let event: string;
  if (decision === "decline") {
    p.status = "declined";
    event = `[EVENT] The customer DECLINED action ${p.id} (${p.action}). Nothing was changed.`;
  } else {
    const r = await runAction(p.action, p.params, { customerId: s.customer.id }, s.role.action_actor);
    p.status = r.ok ? "confirmed" : "failed";
    p.result = r.data;
    event = `[EVENT] The customer CONFIRMED action ${p.id} (${p.action}). ` +
      (r.ok ? `It succeeded (HTTP ${r.status}). Result: ${JSON.stringify(r.data).slice(0, 1500)}`
            : `It FAILED (HTTP ${r.status}): ${JSON.stringify(r.data).slice(0, 1500)}`);
  }
  appendJsonl(s, "actions.jsonl", { id: p.id, action: p.action, status: p.status, result: p.result, at: now() });
  const res = await turn(s, llm, event, { event: true });
  return { proposal: p, ...res };
}

// ------------------------------------------------------------------ run folder (Layer 4)
function writeOutput(s: Session, stage: string, output: unknown) {
  const dir = path.join(s.runDir, stage);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "output.json"), JSON.stringify(output ?? {}, null, 2));
}
function appendJsonl(s: Session, file: string, obj: unknown) {
  fs.appendFileSync(path.join(s.runDir, file), JSON.stringify(obj) + "\n");
}
function appendTranscript(s: Session, who: string, text: string) {
  fs.appendFileSync(path.join(s.runDir, "transcript.md"), `**${who}** [${s.stage}] ${now()}\n\n${text}\n\n`);
}
function persist(s: Session) {
  fs.writeFileSync(path.join(s.runDir, "session.json"), JSON.stringify({
    id: s.id, customer: s.customer.id, role: s.role.role, stage: s.stage, completed: s.completed,
    proposals: s.proposals }, null, 2));
}

/** Customer feedback on a reply (thumbs up/down). Feeds tools/triage.py. */
export function recordFeedback(s: Session, f: { rating: "up" | "down"; reply: string; comment?: string }) {
  const entry = { t: now(), stage: s.stage, customer: s.customer.id, ...f };
  appendJsonl(s, "feedback.jsonl", entry);
  s.trace.push({ type: "feedback", ...entry });
  return entry;
}

export function runFiles(s: Session) {
  const list: string[] = [];
  const walk = (d: string, rel = "") => {
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p, rel + f + "/"); else list.push(rel + f);
    }
  };
  walk(s.runDir);
  return list.sort();
}

export { stageIds };
