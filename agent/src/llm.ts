// Model providers. The runtime speaks Anthropic's message format; the local adapters translate it.
//
//   LLM_PROVIDER=anthropic   (default if ANTHROPIC_API_KEY is set)  model: ANTHROPIC_MODEL
//   LLM_PROVIDER=local       (default otherwise)                   model: LOCAL_MODEL
//     Ollama (default): its native /api/chat, because only that accepts a context size (LOCAL_NUM_CTX).
//       The size must equal the RAG agent's, or Ollama reloads the model whenever the two alternate (CR-0008).
//     Anything else (LM Studio, llama.cpp, vLLM): set LOCAL_LLM_URL to its OpenAI-compatible .../v1 address.
import Anthropic from "@anthropic-ai/sdk";
import type { LLM } from "./runtime.js";

export const PROVIDER = process.env.LLM_PROVIDER ?? (process.env.ANTHROPIC_API_KEY ? "anthropic" : "local");
// 127.0.0.1, not localhost: on Windows "localhost" can try IPv6 first and stall (CR-0008).
const LOCAL_URL = (process.env.LOCAL_LLM_URL ?? process.env.OLLAMA_URL ?? "http://127.0.0.1:11434").replace(/\/$/, "");
const LOCAL_API = process.env.LOCAL_LLM_API ?? (/:11434(\/v1)?$/.test(LOCAL_URL) ? "ollama" : "openai");
export const NUM_CTX = Number(process.env.LOCAL_NUM_CTX ?? 8192);
const KEEP_ALIVE = process.env.LOCAL_KEEP_ALIVE ?? "30m";
const MAX_OUTPUT = 1200;
export const LOCAL_INFO = LOCAL_API === "ollama" ? `${LOCAL_URL} (Ollama, context ${NUM_CTX})` : `${LOCAL_URL} (OpenAI-compatible)`;
export const MODEL = PROVIDER === "anthropic"
  ? process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5"
  : process.env.LOCAL_MODEL ?? "qwen2.5:14b";

export function makeLLM(): LLM {
  if (PROVIDER === "anthropic") return anthropicLLM();
  return LOCAL_API === "ollama" ? ollamaLLM() : localLLM();
}

export function anthropicLLM(): LLM {
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  return async ({ system, messages, tools, toolChoice }) => {
    const res = await client.messages.create({ model: MODEL, max_tokens: MAX_OUTPUT, system, messages, tools,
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

/** Ollama doesn't report a cut-off prompt, it only logs it (CR-0008). Two signs of it:
 *  - it read far fewer tokens than we sent (chars/4 is a low estimate, so normal calls don't trip this), or
 *  - prompt + reply filled the window, so it dropped old context while writing the reply. */
export const looksTruncated = (charsSent: number, tokensRead: number, tokensWritten = 0, window = Infinity) =>
  tokensRead > 0 && (tokensRead < 0.7 * (charsSent / 4) || tokensRead + tokensWritten >= window);

/** Ollama's native chat API. Same message shape as OpenAI's, except tool arguments are objects. */
export function ollamaLLM(url = LOCAL_URL.replace(/\/v1$/, "")): LLM {
  return async ({ system, messages, tools }) => {
    const msgs = toOpenAI(system, messages).map((m) =>
      m.role === "assistant" ? { role: m.role, content: m.content ?? "",
        ...(m.tool_calls ? { tool_calls: m.tool_calls.map((c) => ({ function: { name: c.function.name, arguments: JSON.parse(c.function.arguments) } })) } : {}) }
      : m.role === "tool" ? { role: m.role, content: m.content } : m);
    const toolDefs = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    const res = await fetch(`${url}/api/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, stream: false, keep_alive: KEEP_ALIVE, messages: msgs, tools: toolDefs,
        options: { temperature: 0.2, num_ctx: NUM_CTX, num_predict: MAX_OUTPUT } }),
    }).catch(() => { throw new Error(`Can't reach the local model at ${url}. Is Ollama running (tray app or 'ollama serve')?`); });
    if (!res.ok) throw new Error(`Local model error ${res.status} at ${url}: ${(await res.text()).slice(0, 300)}`);
    const d = await res.json();
    const input = d.prompt_eval_count ?? 0;
    const truncated = looksTruncated(JSON.stringify(msgs).length + JSON.stringify(toolDefs).length, input, d.eval_count ?? 0, NUM_CTX);
    if (truncated) console.warn(`  ! The prompt didn't fit the context window (${input} tokens read, window ${NUM_CTX}). Raise LOCAL_NUM_CTX for both agents.`);
    return { content: fromOpenAI(d.message ?? {}),
      usage: { input_tokens: input, output_tokens: d.eval_count ?? 0, load_ms: Math.round((d.load_duration ?? 0) / 1e6), ...(truncated ? { truncated } : {}) } };
  };
}

// Local servers differ in tool_choice support, so router enforcement for local models relies on the runtime's
// corrective retry (runtime.ts, CR-0004) instead.
export function localLLM(): LLM {
  return async ({ system, messages, tools }) => {
    const res = await fetch(`${LOCAL_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.LOCAL_LLM_KEY ?? "local"}` },
      body: JSON.stringify({
        model: MODEL, temperature: 0.2, max_tokens: MAX_OUTPUT,
        messages: toOpenAI(system, messages),
        tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      }),
    }).catch(() => { throw new Error(`Can't reach the local model at ${LOCAL_URL}. Is that server running?`); });
    if (!res.ok) throw new Error(`Local model error ${res.status} at ${LOCAL_URL}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    return { content: fromOpenAI(data.choices[0].message),
      usage: { input_tokens: data.usage?.prompt_tokens ?? 0, output_tokens: data.usage?.completion_tokens ?? 0 } };
  };
}
