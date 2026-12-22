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

// 4) CR-0009: "Why is it late though?", the live loop. The model called a lookup AND complete_stage in one response, so the
//    customer got a blank reply after 12 model calls. Now the finish is rejected and the model answers from the result.
const route = (stage: string) => () => [use("complete_stage", { output: { requests: ["x"], queue: [stage], order_id: "SO-240205", order_hint: null, notes: "" }, next_stage: stage })];
{
  const s = createSession(await customer("C-1003"));
  const r = await turn(s, scripted([
    route("20-tracking"),
    () => [use("get_shipments", { order_id: "SO-240205" }), use("complete_stage", { output: { order_id: "SO-240205", tracking_number: "1Z9999999999999999" }, next_stage: "00-intake" })],
    (q) => { assert.equal(stageOf(q), "20-tracking"); assert.match(lastUser(q), /Weather delay/); assert.match(lastUser(q), /NOT saved/);
             return [text("A weather delay held it up. It's now due on the updated date.")]; },
  ]), "Why is my sleeping pad late?");
  assert.deepEqual(r.replies, ["A weather delay held it up. It's now due on the updated date."]);
  assert.equal(types(r).filter((t) => t === "premature_finish").length, 1);
  assert.equal(types(r).filter((t) => t === "llm").length, 3);
  console.log("ok 4  finishing before reading the lookup → rejected → answered in 3 model calls (was 12 and a blank reply)");
}

// 5) CR-0009: finishing with no answer is rejected too; if the model never answers, the customer still gets a message
{
  const s = createSession(await customer("C-1003"));
  const finish = () => [use("complete_stage", { output: {}, next_stage: "00-intake" })];
  const r = await turn(s, scripted([route("20-tracking"), () => [use("get_shipments", { order_id: "SO-240205" })], ...Array(10).fill(finish)]), "Why is it late?");
  assert.equal(r.replies.length, 1); assert.match(r.replies[0], /1-800-555-0199/); assert.ok(types(r).includes("no_reply"));
  assert.equal(types(r).filter((t) => t === "llm").length, 5, "gives up after 3 tries");
  console.log("ok 5  a model that never answers → fallback message, never a blank reply");
}

// 6) CR-0009: answered, finished, then routed back to the same stage in the same turn → stopped. Hand-offs still work.
{
  const s = createSession(await customer("C-1003"));
  const r = await turn(s, scripted([
    route("20-tracking"), () => [use("get_shipments", { order_id: "SO-240205" })],
    () => [text("Weather delay."), use("complete_stage", { output: { order_id: "SO-240205" }, next_stage: "00-intake" })],
    route("20-tracking"),
  ]), "Why is it late?");
  assert.deepEqual(r.replies, ["Weather delay."]); assert.ok(types(r).includes("loop_stopped")); assert.equal(r.stage, "00-intake");
  const h = createSession(await customer("C-1001"));
  const r2 = await turn(h, scripted([
    route("10-order-status"), () => [use("list_orders", { open: true })],
    () => [use("complete_stage", { output: { order_id: "SO-240190" }, next_stage: "20-tracking" })],
    () => [use("get_shipments", { order_id: "SO-240190" })], () => [text("It's on its way.")],
  ]), "status of my shoes, and where are they?");
  assert.equal(r2.stage, "20-tracking"); assert.ok(!types(r2).includes("premature_finish"));
  console.log("ok 6  repeat visit → loop stopped; a normal hand-off between stages is untouched");
}
console.log("GUARD TESTS PASSED");
