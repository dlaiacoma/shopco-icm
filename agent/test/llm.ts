// CR-0008: the Ollama adapter sends an explicit context size and notices cut-off prompts.
// Uses a fake Ollama server, so it needs no GPU and no services. Run: npm run test:llm
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type Anthropic from "@anthropic-ai/sdk";
import { NUM_CTX, looksTruncated, ollamaLLM } from "../src/llm.js";

let seen: any; let path = ""; let reply: object = {};
const server = http.createServer((q, r) => {
  let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { path = q.url!; seen = JSON.parse(b); r.end(JSON.stringify(reply)); });
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const llm = ollamaLLM(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
const tools = [{ name: "list_orders", description: "List orders", input_schema: { type: "object", properties: {} } }] as Anthropic.Tool[];
const messages: Anthropic.MessageParam[] = [
  { role: "user", content: "What active orders do I have?" },
  { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "list_orders", input: { open: true } }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "[]" }] },
];

reply = { message: { content: "", tool_calls: [{ function: { name: "list_orders", arguments: { open: true } } }] }, prompt_eval_count: 90, eval_count: 12, load_duration: 5e6 };
const a = await llm({ system: "Be brief.", messages, tools });
assert.equal(path, "/api/chat");
assert.equal(seen.options.num_ctx, NUM_CTX);
assert.equal(seen.stream, false);
assert.deepEqual(seen.messages[2].tool_calls[0].function.arguments, { open: true }, "arguments are an object, not a string");
assert.deepEqual(seen.messages[3], { role: "tool", content: "[]" });
assert.deepEqual((a.content[0] as Anthropic.ToolUseBlock).input, { open: true });
assert.deepEqual(a.usage, { input_tokens: 90, output_tokens: 12, load_ms: 5 });
console.log("ok 1  explicit context size, tool calls round-trip, normal call not flagged");

reply = { message: { content: "hi" }, prompt_eval_count: 2050, eval_count: 195 }; // the live failure: 2,050 of 4,228 tokens
const b = await llm({ system: "x".repeat(4228 * 3.6), messages, tools });
assert.equal(b.usage!.truncated, true);
assert.equal(looksTruncated(100, 4091, 51, 4096), true, "window filled while replying");
assert.equal(looksTruncated(4228 * 3.6, 4228, 195, 8192), false);
console.log("ok 2  both kinds of cut-off prompt are flagged");
server.close();
console.log("LLM ADAPTER TESTS PASSED");
