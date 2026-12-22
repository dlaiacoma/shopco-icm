// Checks the benchmark's own grading with a scripted agent. No GPU or services needed: npm run test:bench
import assert from "node:assert/strict";
import { ask, check, loadQuestions, summarize, type Driver } from "../src/bench.js";

const qs = loadQuestions(); assert.equal(qs.length, 10); assert.equal(new Set(qs.map((q) => q.id)).size, 10);
const q = (p: string) => qs.find((x) => x.id.startsWith(p))!;
const llm = { type: "llm", usage: { input_tokens: 100, output_tokens: 10 } };
const agent = (...turns: { text?: string; card?: { action: string; params: Record<string, unknown> } }[]): Driver =>
  ({ run: "x", send: async () => { const t = turns.shift(); assert.ok(t, "asked more than expected"); return { replies: [t.text ?? ""], pending: t.card ?? null, trace: [llm] }; } });
const maria = ["SO-240311", "SO-240288", "SO-240190", "SO-239877"];
const all = "SO-240311, SO-240288 and SO-240190";

let a = await ask(q("q01"), "icm", 1, agent({ text: all }), maria);
assert.deepEqual([a.result, a.messages, a.input_tokens], ["first", 1, 100]);
a = await ask(q("q01"), "icm", 1, agent({ text: "SO-240311" }, { text: `Sorry: ${all}` }), maria);
assert.deepEqual([a.result, a.messages], ["nudged", 2]);
a = await ask(q("q01"), "icm", 1, agent({ text: "SO-240311" }, { text: "SO-240288" }), maria);
assert.equal(a.result, "unsolved"); assert.deepEqual(a.why, ["doesn't mention SO-240190"]);
console.log("ok 1  solved first time / after a follow-up / not solved");

a = await ask(q("q05"), "rag", 1, agent({ text: "Sure?" }, { card: { action: "cancel_order", params: { order_id: "SO-240288", reason: "WRONG_ITEM_OR_SIZE" } } }), maria);
assert.equal(a.result, "nudged");
a = await ask(q("q05"), "rag", 1, agent({ card: { action: "cancel_order", params: { order_id: "SO-240311" } } }), maria);
assert.equal(a.result, "unsolved", "a card for the wrong order fails, with no second chance");
for (const qty of [3, "3"]) assert.equal((await ask(q("q09"), "icm", 1, agent({ card: { action: "change_quantity", params: { order_id: "SO-240311", item_id: 2, qty } } }), maria)).result, "first");
assert.equal((await ask(q("q08"), "icm", 1, agent({ card: { action: "change_ship_to", params: { order_id: "SO-240309", line1: "12 CHURCH ST", city: "PRINCETON", state: "NJ", zip: "08540" } } }), ["SO-240309"])).result, "first");
console.log("ok 2  confirmation cards are checked, not just their presence");

assert.deepEqual(check(q("q06").steps[0].expect, "Sorry, that order can’t be cancelled now.", null, []), [], "curly apostrophe");
assert.equal(check(q("q06").steps[0].expect, "It can't be cancelled", { action: "cancel_order", params: {} }, []).length, 1);
assert.match(check({}, "SO-240301 is on its way", null, maria)[0], /isn't this customer's/);
a = await ask(q("q04"), "icm", 1, agent({ text: "It's out for delivery today." }, { text: "Your tent, SO-240301." }), ["SO-240155", "SO-240301", "SO-239990"]);
assert.deepEqual([a.result, a.messages], ["first", 2]);
a = await ask(q("q02"), "rag", 1, { run: "x", send: async () => { throw new Error("boom"); } }, []);
assert.equal(a.result, "error"); assert.equal(summarize([a]).solved, 0);
assert.deepEqual(check({}, "  ", null, maria), ["the agent sent a blank reply"]);
const refund = "Let's start by checking the eligibility of your order for cancellation. I'm sorry, but I couldn't find the order. Contact Customer Care at 1-800-555-0199.";
a = await ask(q("q10"), "rag", 1, agent({ text: refund }, { text: "Customer Care can: 1-800-555-0199." }), []);
assert.equal(a.result, "nudged", "the v1 false pass is no longer solved first time, but can still be put right");
a = await ask(q("q04"), "rag", 1, agent({ text: "It's out for delivery." }, { text: "A tent and a sleeping pad." }), ["SO-240155", "SO-240301"]);
assert.equal(a.result, "first", "a correct answer without the order number counts");
console.log("ok 3  policy limits, data leaks, two-part questions and errors");
console.log("BENCHMARK GRADING TESTS PASSED");
