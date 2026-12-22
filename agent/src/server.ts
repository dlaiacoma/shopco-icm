// ICM agent server (port 8787). The UI proxies /agent/* here.
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { ICM_ROOT, readIcmFile, stageIds } from "./icm.js";
import { LOCAL_INFO, MODEL, PROVIDER, makeLLM } from "./llm.js";
import { currentRun, listRuns, readRun, startRun, stopRun, withSummary } from "./bench.js";
import { createSession, getSession, recordFeedback, resolveAction, runFiles, turn, type LLM } from "./runtime.js";

export function buildApp(llm: LLM) {
const app = express();
app.use(express.json());
const ADDRESS = process.env.ADDRESS_SVC_URL ?? "http://127.0.0.1:8001";

const wrap = (fn: express.RequestHandler): express.RequestHandler => async (req, res, next) => {
  try { await fn(req, res, next); } catch (e) {
    const err = e as { status?: number; message?: string };
    console.error(err.message ?? e);
    res.status(err.status && err.status < 600 ? err.status : 500).json({ error: err.message ?? String(e) });
  }
};
const session = (req: express.Request) => {
  const s = getSession(req.params.id);
  if (!s) throw Object.assign(new Error("Unknown session"), { status: 404 });
  return s;
};

app.get("/agent/health", (_req, res) => res.json({
  ok: true, model: MODEL, provider: PROVIDER, icm_root: ICM_ROOT, stages: stageIds(),
  has_key: PROVIDER !== "anthropic" || !!process.env.ANTHROPIC_API_KEY }));

app.post("/agent/sessions", wrap(async (req, res) => {
  const cid = String(req.body.customer_id ?? "");
  const r = await fetch(`${ADDRESS}/customers/${encodeURIComponent(cid)}`).catch(() => {
    throw Object.assign(new Error(`Can't reach the address service at ${ADDRESS}. Is 'python -m services.run_services' running?`), { status: 503 });
  });
  if (!r.ok) throw Object.assign(new Error(`Customer ${cid} not found`), { status: 404 });
  const s = createSession(await r.json());
  res.json({ session_id: s.id, stage: s.stage, run: `runs/${s.id}` });
}));

app.post("/agent/sessions/:id/messages", wrap(async (req, res) => {
  const s = session(req);
  if (s.proposals.some((p) => p.status === "pending"))
    throw Object.assign(new Error("Please confirm or decline the pending change first."), { status: 409 });
  res.json({ ...(await turn(s, llm, String(req.body.text ?? ""))), files: runFiles(s) });
}));

// The ONLY path that executes a write: the customer's click on the confirmation card.
app.post("/agent/sessions/:id/actions/:aid/:decision(confirm|decline)", wrap(async (req, res) => {
  const s = session(req);
  const out = await resolveAction(s, llm, req.params.aid, req.params.decision as "confirm" | "decline");
  res.json({ ...out, files: runFiles(s) });
}));

app.post("/agent/sessions/:id/feedback", wrap(async (req, res) => {
  const s = session(req);
  const rating = req.body.rating === "up" ? "up" : "down";
  res.json(recordFeedback(s, { rating, reply: String(req.body.reply ?? ""), comment: req.body.comment ? String(req.body.comment) : undefined }));
}));

app.get("/agent/sessions/:id", wrap(async (req, res) => {
  const s = session(req);
  res.json({ id: s.id, stage: s.stage, completed: s.completed, proposals: s.proposals, files: runFiles(s) });
}));

// Read any workspace file (contracts, sources, run outputs) for the inspector panel.
app.get("/agent/icm/file", wrap(async (req, res) => {
  res.type("text/plain").send(readIcmFile(String(req.query.path ?? "")));
}));

// Benchmark tab: the 10-question test set, run against both agents one at a time (bench.ts).
app.get("/agent/bench", wrap(async (_req, res) => {
  const c = currentRun();
  res.json({ running: c?.status === "running" ? withSummary(c) : null, last_error: c?.status === "failed" ? c.error : null, runs: listRuns() });
}));
app.get("/agent/bench/:id", wrap(async (req, res) => { res.json(readRun(req.params.id)); }));
app.post("/agent/bench/start", wrap(async (req, res) => {
  const { run } = await startRun(Number(req.body.rounds) === 3 ? 3 : 1, llm);
  res.json({ id: run.id });
}));
app.post("/agent/bench/stop", wrap(async (_req, res) => { stopRun(); res.json({ ok: true }); }));

return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
const PORT = Number(process.env.AGENT_PORT ?? 8787);
buildApp(makeLLM()).listen(PORT, () => {
  console.log(`ICM agent on http://localhost:${PORT}  provider=${PROVIDER}  model=${MODEL}  workspace=${ICM_ROOT}`);
  if (PROVIDER === "anthropic" && !process.env.ANTHROPIC_API_KEY) console.warn("  ! ANTHROPIC_API_KEY is not set. Chat requests will fail.");
  if (PROVIDER === "local") console.log(`  local endpoint: ${LOCAL_INFO}`);
});
}
