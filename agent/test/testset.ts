// Runs the 10-question test set from the command line: npm run testset            (once per system)
//                                                       npm run testset -- --runs 3
import { makeLLM } from "../src/llm.js";
import { startRun, withSummary } from "../src/bench.js";

const i = process.argv.indexOf("--runs");
const rounds = i > 0 ? Math.max(1, Number(process.argv[i + 1]) || 1) : 1;
const label = { first: "solved", nudged: "solved after a follow-up", unsolved: "NOT SOLVED", error: "ERROR" };
try {
  const { run, done } = await startRun(rounds, makeLLM(), (a) =>
    console.log(`${a.system.toUpperCase()}  ${a.question.padEnd(24)} ${(a.ms / 1000).toFixed(1).padStart(5)}s  ${label[a.result]}${a.why.length ? `: ${a.why.join("; ")}` : ""}`));
  const s = withSummary(await done).summary;
  for (const k of ["icm", "rag"] as const)
    console.log(`\n${k.toUpperCase()}  solved ${s[k].solved}/${s[k].answers} (${s[k].first} on the first message) · median ${(s[k].median_ms / 1000).toFixed(1)}s · ${s[k].input_tokens} input tokens per question`);
  console.log(`\nSaved to improve/benchmarks/testset/${run.id}.json. Open the Benchmark tab to see it.`);
  if (run.error) { console.error(run.error); process.exit(1); }
  process.exit(0);
} catch (e) { console.error((e as Error).message); process.exit(1); }
