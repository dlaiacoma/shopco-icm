// Evaluate step of the improvement loop: replay golden conversations against the configured model.
//   npm run eval                      # all cases in improve/evals/cases   (services must be running, freshly seeded)
//   npm run eval -- cr0001            # only cases whose id contains "cr0001"
// Writes improve/evals/results/<date>-<model>.md. Exit code 1 if any case fails.
import fs from "node:fs";
import path from "node:path";
import { MODEL, PROVIDER, makeLLM } from "../src/llm.js";
import { createSession, turn, type LLM } from "../src/runtime.js";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const CASES = path.join(ROOT, "improve", "evals", "cases");
const RESULTS = path.join(ROOT, "improve", "evals", "results");
const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://localhost:8001";

interface Case {
  id: string; origin: string; customer_id: string; messages: string[];
  expect: {
    final_reply_must_mention?: string[]; final_reply_must_not_mention?: string[];
    final_reply_must_mention_one_of?: string[][];
    forbid_tool_args?: { tool: string; arg: string; on_turn?: number }[];
    no_proposal?: boolean;
    must_reach_stages?: string[];        // the conversation must pass through these stages (process, not just output)
  };
}

export async function runCase(c: Case, llm: LLM) {
  const cust = await (await fetch(`${ADDRESS}/customers/${c.customer_id}`)).json();
  const s = createSession(cust);
  const failures: string[] = [];
  let final = "";
  let proposal = false;
  for (let i = 0; i < c.messages.length; i++) {
    const r = await turn(s, llm, c.messages[i]);
    if (r.pending) proposal = true;
    if (i === c.messages.length - 1) final = r.replies.join("\n");
    for (const f of c.expect.forbid_tool_args ?? []) {
      if (f.on_turn && f.on_turn !== i + 1) continue;
      for (const t of r.trace) if (t.type === "tool" && t.name === f.tool) {
        const v = (t.input as Record<string, unknown> | undefined)?.[f.arg];
        if (v !== undefined && v !== null && v !== "") failures.push(`turn ${i + 1}: ${f.tool} called with ${f.arg}=${JSON.stringify(v)}`);
      }
    }
  }
  for (const m of c.expect.final_reply_must_mention ?? []) if (!final.includes(m)) failures.push(`final reply missing "${m}"`);
  for (const m of c.expect.final_reply_must_not_mention ?? []) if (final.includes(m)) failures.push(`final reply should not mention "${m}"`);
  for (const group of c.expect.final_reply_must_mention_one_of ?? [])
    if (!group.some((m) => final.includes(m))) failures.push(`final reply mentions none of ${JSON.stringify(group)}`);
  if (c.expect.no_proposal && proposal) failures.push("proposed an action but should not have");
  const visited = new Set([...s.completed.map((x) => x.stage), s.stage]);
  for (const st of c.expect.must_reach_stages ?? [])
    if (!visited.has(st)) failures.push(`never reached stage ${st} (visited: ${[...visited].join(", ")})`);
  return { id: c.id, pass: failures.length === 0, failures, final, run: s.id };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const filter = process.argv[2] ?? "";
  const cases: Case[] = fs.readdirSync(CASES).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(CASES, f), "utf8"))).filter((c) => c.id.includes(filter));
  console.log(`eval  ${cases.length} case(s)  provider=${PROVIDER} model=${MODEL}\n`);
  const llm = makeLLM();
  const results = [];
  for (const c of cases) {
    try { results.push(await runCase(c, llm)); }
    catch (e) { results.push({ id: c.id, pass: false, failures: [`error: ${(e as Error).message}`], final: "", run: "" }); }
    const r = results.at(-1)!;
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.id}${r.pass ? "" : "\n      - " + r.failures.join("\n      - ")}`);
  }
  const passed = results.filter((r) => r.pass).length;
  console.log(`\n${passed}/${results.length} passed`);
  fs.mkdirSync(RESULTS, { recursive: true });
  const file = path.join(RESULTS, `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${MODEL.replace(/[^\w.-]/g, "_")}.md`);
  fs.writeFileSync(file, [
    `# Eval results: ${MODEL} (${PROVIDER})`, "", `${new Date().toISOString()}. **${passed}/${results.length} passed**`, "",
    "| Case | Result | Failures | Run folder |", "|---|---|---|---|",
    ...results.map((r) => `| ${r.id} | ${r.pass ? "✅ pass" : "❌ fail"} | ${r.failures.join("; ").replace(/\|/g, "/")} | \`icm/runs/${r.run}\` |`),
    "", "## Final replies", "",
    ...results.flatMap((r) => [`### ${r.id}`, "", "```", r.final || "(none)", "```", ""]),
  ].join("\n"));
  console.log(`results  ->  ${path.relative(ROOT, file)}`);
  process.exit(passed === results.length ? 0 : 1);
}
