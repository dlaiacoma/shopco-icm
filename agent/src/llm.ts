// Model providers. The runtime speaks Anthropic's message format; the local adapter translates
// to/from the OpenAI-compatible chat API that Ollama, LM Studio, llama.cpp server and vLLM expose.
//
//   LLM_PROVIDER=anthropic   (default if ANTHROPIC_API_KEY is set)  model: ANTHROPIC_MODEL
//   LLM_PROVIDER=local       (default otherwise)                   model: LOCAL_MODEL, url: LOCAL_LLM_URL
import Anthropic from "@anthropic-ai/sdk";
import type { LLM } from "./runtime.js";

export const PROVIDER = process.env.LLM_PROVIDER ?? (process.env.ANTHROPIC_API_KEY ? "anthropic" : "local");
const LOCAL_URL = (process.env.LOCAL_LLM_URL ?? "http://localhost:11434/v1").replace(/\/$/, ""); // Ollama default
export const MODEL = PROVIDER === "anthropic"
  ? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5"
  : process.env.LOCAL_MODEL ?? "qwen2.5:14b";

export function makeLLM(): LLM {
  return PROVIDER === "anthropic" ? anthropicLLM() : localLLM();
}

export function anthropicLLM(): LLM {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  return async ({ system, messages, tools, toolChoice }) => {
    const res = await client.messages.create({ model: MODEL, max_tokens: 1200, system, messages, tools,
      ...(toolChoice ? { tool_choice: { type: toolChoice } } : {}) });
    return { content: res.content, usage: { input_tokens: res.usage.input_tokens, output_tokens: res.usage.output_tokens } };
  };
}

// ---------------------------------------------------------------- OpenAI-compatible (local)
type OAIMsg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

export function toOpenAI(system: string, messages: Anthropic.MessageParam[]): OAIMsg[] {
  const out: OAIMsg[] = [{ role: "system", content: system }];
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content } as Anthropic.TextBlockParam] : m.content;
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlockParam).text).join("\n");
      const calls = blocks.filter((b) => b.type === "tool_use").map((b) => {
        const u = b as Anthropic.ToolUseBlockParam;
        return { id: u.id, type: "function" as const, function: { name: u.name, arguments: JSON.stringify(u.input ?? {}) } };
      });
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of blocks) if (b.type === "tool_result") {
        const r = b as Anthropic.ToolResultBlockParam;
        out.push({ role: "tool", tool_call_id: r.tool_use_id,
          content: typeof r.content === "string" ? r.content : JSON.stringify(r.content) });
      }
      const text = blocks.filter((b) => b.type === "text").map((b) => (b as Anthropic.TextBlockParam).text).join("\n");
      if (text) out.push({ role: "user", content: text });
    }
  }
  return out;
}

export function fromOpenAI(msg: { content?: string | null; tool_calls?: { id?: string; function: { name: string; arguments: string | object } }[] }): Anthropic.ContentBlock[] {
  const content: Anthropic.ContentBlock[] = [];
  if (msg.content?.trim()) content.push({ type: "text", text: msg.content.trim(), citations: null } as Anthropic.TextBlock);
  (msg.tool_calls ?? []).forEach((c, i) => {
    let input: unknown = c.function.arguments;
    if (typeof input === "string") { try { input = JSON.parse(input || "{}"); } catch { input = {}; } }
    content.push({ type: "tool_use", id: c.id || `call_${Date.now()}_${i}`, name: c.function.name, input } as Anthropic.ToolUseBlock);
  });
  return content;
}

// Local servers differ in tool_choice support, so router enforcement for local models relies on the runtime's
// corrective retry (runtime.ts, CR-0004) instead.
export function localLLM(): LLM {
  return async ({ system, messages, tools }) => {
    const res = await fetch(`${LOCAL_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.LOCAL_LLM_KEY ?? "local"}` },
      body: JSON.stringify({
        model: MODEL, temperature: 0.2, max_tokens: 1200,
        messages: toOpenAI(system, messages),
        tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      }),
    }).catch(() => { throw new Error(`Can't reach the local model at ${LOCAL_URL}. Is Ollama running (tray app or 'ollama serve')?`); });
    if (!res.ok) throw new Error(`Local model error ${res.status} at ${LOCAL_URL}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    return { content: fromOpenAI(data.choices[0].message),
      usage: { input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 } };
  };
}
