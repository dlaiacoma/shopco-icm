// Deterministic replay of the conversation that surfaced CR-0001 (observed on qwen2.5:14b, 2026-12-17).
// A scripted stand-in plays the model's observed behavior, so the detector (tools/triage.py) and the eval
// harness can be demonstrated without a GPU. Run: npm run repro   (services running, freshly seeded)
// Guards are OFF here: this replays historical (round-1) behavior. With the round-3 runtime guards on, this exact
// script would be corrected mid-conversation (see test/guards.ts).
import type Anthropic from "@anthropic-ai/sdk";
import { createSession, recordFeedback, turn, type LLM } from "../src/runtime.js";
import { runCase } from "./eval.js";
import fs from "node:fs";
import path from "node:path";

let n = 0;
const use = (name: string, input: object) => ({ type: "tool_use", id: `tu_${++n}`, name, input }) as Anthropic.ToolUseBlock;
const text = (t: string) => ({ type: "text", text: t, citations: null }) as Anthropic.TextBlock;

const observed = (): Anthropic.ContentBlock[][] => [
  // turn 1: "SO-240155"
  [text("Hello James, how can I assist you today?")],
  [text("It looks like you might be trying to reference an order number. Could you tell me what you'd like to know about it or what you need help with? If you're not sure which order you're referring to, I can list your recent orders for you.")],
  // turn 2: "what status is this order in? SO-240155"
  [use("complete_stage", { output: { requests: ["order status"], queue: ["10-order-status"], order_id: "SO-240155", notes: "" }, next_stage: "10-order-status" })],
  [use("get_order", { order_id: "SO-240155" })],
  [text("Your order SO-240155 is currently **out for delivery**. It was placed on Mon, Dec 14 and has a total of $88.19. Is there anything else you need help with regarding this order?")],
  // turn 3: "what active orders do I have?"  <- the miss: filters to PLACED, omits the out-for-delivery order
  [use("list_orders", { status: "PLACED" })],
  [text("You have one active order:\n\n- **Order ID:** SO-240301\n- **Status:** Placed\n- **Total:** $581.86\n- **Placed On:** Thu, Dec 17\n- **Items:** 3\n\nThis order is currently in the **Placed** status. Is there anything else you need help with?")],
];

function scripted(): LLM {
  const q = observed();
  // turn 1 arrives as two separate text blocks in the transcript; emit them as one response
  const first = [...q.shift()!, ...q.shift()!];
  q.unshift(first);
  return async () => ({ content: q.shift() ?? [text("(end of replay)")] });
}

const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://localhost:8001";
const cust = await (await fetch(`${ADDRESS}/customers/C-1002`)).json();

// 1) Replay the conversation and leave the customer's thumbs-down, exactly as a real session would.
const s = createSession(cust, "digital-assistant", { guards: false });
const llm = scripted();
for (const m of ["SO-240155", "what status is this order in? SO-240155", "what active orders do I have?"]) {
  const r = await turn(s, llm, m);
  console.log(`> ${m}\n${r.replies.map((x) => "  " + x.replace(/\n/g, "\n  ")).join("\n")}\n`);
}
recordFeedback(s, { rating: "down", reply: "You have one active order: SO-240301 …",
  comment: "It left out SO-240155, which is out for delivery right now" });
console.log(`run folder: icm/runs/${s.id}`);

// 2) Score the same behavior with the CR-0001 golden case. It should FAIL.
const c = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../../improve/evals/cases/cr0001-james-active-orders.json"), "utf8"));
const r = await runCase(c, scripted(), { guards: false });
console.log(`\neval ${c.id}: ${r.pass ? "PASS" : "FAIL"}\n  - ${r.failures.join("\n  - ")}`);
