// End-to-end smoke test of the ICM runtime against the live Python services, with a scripted
// stand-in for the model (no API key needed). Run: npm run smoke   (services must be running)
import assert from "node:assert/strict";
import fs from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { createSession, resolveAction, turn, type LLM } from "../src/runtime.js";

let n = 0;
const use = (name: string, input: object) => ({ type: "tool_use", id: `tu_${++n}`, name, input }) as Anthropic.ToolUseBlock;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.TextBlock;

type Step = { stage: string; check?: (req: Parameters<LLM>[0]) => void; reply: Anthropic.ContentBlock[] };
const script: Step[] = [
  { stage: "00-intake",
    check: (req) => assert.deepEqual(req.tools.map((t) => t.name), ["ask_customer", "complete_stage"], "CR-0002/0004: intake is router-only"),
    reply: [text("Hi Maria! Let me look at that order."),
    use("complete_stage", { output: { requests: ["cancel SO-240288"], queue: ["40-cancel-check"], order_id: "SO-240288", notes: "" }, next_stage: "40-cancel-check" })] },
  { stage: "40-cancel-check",
    check: (req) => {
      assert.ok(req.system.includes('scope="§3, §4.1-4.4, §4.6, §5.1-5.4"'), "SOP-400 scoped load");
      assert.ok(req.system.includes("4.2 A cancellation reason is required"), "SOP-400 §4.2 present");
      assert.ok(req.system.includes("4.6 Gold members may cancel"), "CR-0006: SOP-400 §4.6 loaded");
      assert.ok(!req.system.includes("## 6. Systems"), "SOP-400 §6 not loaded");
      assert.ok(req.tools.some((t) => t.name === "get_eligibility"));
      assert.ok(!req.tools.some((t) => t.name === "propose_action"), "no actions in check stage");
      const blocks = req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
      assert.ok(!blocks.some((b) => b.type === "tool_use"), "intake tool traffic compacted away");
      assert.ok(req.system.includes("4.1 Identify the order. (a)"), "CR-0003: SOP-200 §4.1 order identification loaded");
    },
    reply: [use("get_eligibility", { order_id: "SO-240288" }), use("get_order", { order_id: "SO-240301" })] },
  { stage: "40-cancel-check",
    check: (req) => {
      const last = req.messages[req.messages.length - 1].content as Anthropic.ToolResultBlockParam[];
      assert.match(String(last[0].content), /"can_cancel":true/);
      assert.match(String(last[1].content), /not found on this customer's account/, "ownership enforced");
    },
    reply: [text("I can cancel that. May I ask why?")] },
  // customer replies
  { stage: "40-cancel-check", reply: [use("list_cancel_reasons", {}), use("validate_address", { line1: "x", city: "y", state: "NJ", zip: "07874" })] },
  { stage: "40-cancel-check",
    check: (req) => {
      const last = req.messages[req.messages.length - 1].content as Anthropic.ToolResultBlockParam[];
      assert.match(String(last[1].content), /not allowed in stage/, "tool outside stage denied");
    },
    reply: [use("complete_stage", { output: { order_id: "SO-240288", eligible: true, reason: "NO_LONGER_NEEDED", reason_text: "don't need it", items: ["Stormline Rain Jacket"], total: 169.53 }, next_stage: "41-cancel-submit" })] },
  { stage: "41-cancel-submit",
    check: (req) => {
      assert.ok(req.system.includes('"reason": "NO_LONGER_NEEDED"'), "L4 output from stage 40 loaded");
      assert.ok(req.tools.some((t) => t.name === "propose_action"));
    },
    reply: [text("Order SO-240288 (Rain Jacket, $169.53). Cancelling can't be undone. Please confirm below."),
      use("propose_action", { action: "cancel_order", params: { order_id: "SO-240288", reason: "NO_LONGER_NEEDED" }, summary: "Cancel order SO-240288" })] },
  // after confirm click
  { stage: "41-cancel-submit",
    check: (req) => {
      const last = req.messages[req.messages.length - 1];
      assert.match(JSON.stringify(last.content), /CONFIRMED action a1 \(cancel_order\)\. It succeeded/);
    },
    reply: [use("get_order", { order_id: "SO-240288" })] },
  { stage: "41-cancel-submit", reply: [text("Done. SO-240288 is cancelled."),
    use("complete_stage", { output: { order_id: "SO-240288", outcome: "cancelled", detail: "" }, next_stage: "00-intake" })] },
  { stage: "00-intake", reply: [text("Anything else I can help with?")] },
];

const fake: LLM = async (req) => {
  const step = script.shift();
  assert.ok(step, "script exhausted");
  const stage = req.system.match(/current_stage: (\S+)/)![1];
  assert.equal(stage, step.stage, "stage");
  step.check?.(req);
  return { content: step.reply };
};

const s = createSession({ id: "C-1001", first_name: "Maria", last_name: "Alvarez", tier: "Gold", email: "" });
let r = await turn(s, fake, "Please cancel my rain jacket order");
assert.equal(r.stage, "40-cancel-check");
console.log("turn 1 ok:", r.replies, "| context tokens:", r.trace.filter((t) => t.type === "context").map((t) => `${t.stage}=${t.total_tokens}`).join(", "));
r = await turn(s, fake, "I just don't need it anymore");
assert.equal(r.pending?.action, "cancel_order");
console.log("turn 2 ok: proposal", r.pending?.id, r.pending?.summary);
const c = await resolveAction(s, fake, r.pending!.id, "confirm");
assert.equal(c.proposal.status, "confirmed");
assert.equal(c.stage, "00-intake");
const order = await (await fetch("http://localhost:8002/orders/SO-240288")).json();
assert.equal(order.status, "CANCELLED");
const hist = await (await fetch("http://localhost:8002/orders/SO-240288/history")).json();
assert.equal(hist.at(-1).actor, "chatbot:user-confirmed");
for (const f of ["00-intake/output.json", "40-cancel-check/output.json", "41-cancel-submit/output.json", "actions.jsonl", "transcript.md"])
  assert.ok(fs.existsSync(`${s.runDir}/${f}`), f);
assert.equal(script.length, 0);
console.log("confirm ok:", c.replies, "| order now", order.status, "by", hist.at(-1).actor);
console.log("run folder:", s.runDir);
console.log("SMOKE TEST PASSED");
