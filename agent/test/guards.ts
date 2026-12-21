// Round-3 guard tests (CR-0004, CR-0005). A scripted model reproduces the exact failure patterns seen with
// qwen2.5:14b in the round-2 live eval, and the runtime must correct them. Run: npm run test:guards (services running).
import assert from "node:assert/strict";
import type Anthropic from "@anthropic-ai/sdk";
import { createSession, turn, type LLM } from "../src/runtime.js";

let n = 0;
const use = (name: string, input: object) => ({ type: "tool_use", id: `g${++n}`, name, input }) as Anthropic.ToolUseBlock;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.TextBlock;
type Step = (req: Parameters<LLM>[0]) => Anthropic.ContentBlock[];
const scripted = (steps: Step[]): LLM => async (req) => {
  const f = steps.shift(); assert.ok(f, "script exhausted"); return { content: f(req) };
};
const stageOf = (req: Parameters<LLM>[0]) => req.system.match(/current_stage: (\S+)/)![1];
const lastUser = (req: Parameters<LLM>[0]) => JSON.stringify(req.messages.at(-1)?.content);
const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://localhost:8001";
const customer = async (id: string) => (await fetch(`${ADDRESS}/customers/${id}`)).json();
const types = (r: { trace: { type: string }[] }) => r.trace.map((t) => t.type);

// 1) CR-0004 + CR-0005: "Where are my running shoes?", the live failure (intake chatted, asked for an order number)
{
  const s = createSession(await customer("C-1001"));
  const r = await turn(s, scripted([
    (q) => { assert.equal(stageOf(q), "00-intake");
             assert.deepEqual(q.tools.map((t) => t.name), ["ask_customer", "complete_stage"]);
             return [text("Could you please provide the order number for your running shoes?")]; },        // ← live behavior
    (q) => { assert.match(lastUser(q), /RUNTIME CHECK.*router stage/i);
             return [use("ask_customer", { reason: "too_vague_to_route", text: "Which order do you mean?" })]; },
    (q) => { assert.match(lastUser(q), /must be routed with complete_stage/);
             return [use("complete_stage", { output: { requests: ["where are running shoes"], queue: ["20-tracking"], order_id: null, order_hint: "running shoes", notes: "" }, next_stage: "20-tracking" })]; },
    (q) => { assert.equal(stageOf(q), "20-tracking"); return [text("Your shoes are on the way!")]; },          // ← answer without lookup
    (q) => { assert.match(lastUser(q), /RUNTIME CHECK.*Don't answer from memory/);
             return [use("list_orders", {})]; },
    (q) => { assert.match(lastUser(q), /Ridgeline Trail Running Shoe/); return [use("get_shipments", { order_id: "SO-240190" })]; },
    () => [text("Found it: your running shoes are on order SO-240190 and on their way.")],
  ]), "Where are my running shoes?");
  assert.deepEqual(r.replies, ["Found it: your running shoes are on order SO-240190 and on their way."], "rejected texts never reach the customer");
  assert.equal(r.stage, "20-tracking");
  for (const t of ["router_violation", "ask_rejected", "grounding_violation"]) assert.ok(types(r).includes(t), t);
  console.log("ok 1  router chat → corrected → routed by product; ungrounded answer → corrected → looked up");
}

// 2) CR-0004: a real greeting is allowed through ask_customer
{
  const s = createSession(await customer("C-1002"));
  const r = await turn(s, scripted([() => [use("ask_customer", { reason: "no_request", text: "Hi James! What can I help you with?" })]]), "hi");
  assert.deepEqual(r.replies, ["Hi James! What can I help you with?"]);
  assert.equal(r.stage, "00-intake");
  console.log("ok 2  greeting answered via ask_customer, stays in intake");
}

// 3) CR-0005: the James follow-up, answered from memory in round 2, is re-routed and re-queried
{
  const s = createSession(await customer("C-1002"));
  await turn(s, scripted([
    () => [use("complete_stage", { output: { requests: ["status"], queue: ["10-order-status"], order_id: "SO-240155", order_hint: null, notes: "" }, next_stage: "10-order-status" })],
    () => [use("get_order", { order_id: "SO-240155" })],
    () => [text("SO-240155 is out for delivery today.")],
  ]), "what's the status of SO-240155?");
  const r = await turn(s, scripted([
    (q) => { assert.equal(stageOf(q), "00-intake", "single-turn stage auto-closed back to intake");
             return [use("complete_stage", { output: { requests: ["active orders"], queue: ["10-order-status"], order_id: null, order_hint: null, notes: "" }, next_stage: "10-order-status" })]; },
    () => [text("Your only active order is SO-240155.")],                                                    // ← live behavior
    (q) => { assert.match(lastUser(q), /RUNTIME CHECK/); return [use("list_orders", { open: true })]; },
    () => [text("You have two open orders: SO-240301 (placed) and SO-240155 (out for delivery).")],
  ]), "what active orders do I have?");
  assert.ok(types(r).includes("auto_close") && types(r).includes("grounding_violation"));
  assert.ok(r.replies.join(" ").includes("SO-240301") && !r.replies.join(" ").includes("only active order"));
  console.log("ok 3  follow-up re-routed (auto_close) and forced to look up (grounding) → both orders");
}
console.log("GUARD TESTS PASSED");
