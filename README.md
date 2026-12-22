# ShopCo: legacy order platform + ICM chatbot

A mock e-commerce customer-care platform, built to show how real SOPs and real APIs can be compiled into an
**ICM (Interpretable Context Methodology)** chatbot: numbered stage folders and Markdown contracts, with one agent reading the right files at the right time.

This Gist! Compare two different Agent architectures and their usage.  One is a RAG based multi-agent system and the other is an ICM (Interpretable Context Methodology) agent.  See real time token use, accuracy, speed, and knowledge improvements!
<img width="1048" height="937" alt="image" src="https://github.com/user-attachments/assets/5d86cb1f-df56-4c3e-9405-2ca07cd6d930" />


| Step | What | Where |
|---|---|---|
| 1 | Four Python microservices with dummy data: **Address** (with validation), **Order Status**, **Tracking**, **Order Management** | `services/` |
| 2 | SOPs and a guide as Word documents | `sops/` |
| 3 | The "legacy" TypeScript Care Console: one screen per API | `ui/src/pages/` |
| 4 | The ICM chatbot. Knowledge compiled from the SOPs, tools compiled from the APIs | `icm/`, `agent/`, `ui/src/assistant/` |
| 5 | A self-improvement loop: feedback → detection → diagnosis → SOP increment → evals | `improve/`, `tools/triage.py` |
| 6 | A **LangGraph multi-agent RAG** comparison system on the same platform, plus a benchmark harness | `rag/`, `agent/test/eval.ts --system rag` |
| 7 | **⇄ Compare** tab: one question goes to both assistants at once, with side-by-side answers, paths, tokens and an agreement check | `ui/src/compare/` |

> ### ⭐ Case study: [how the bot improved itself (three rounds, five change requests)](SELF-IMPROVEMENT.md)
> **Round 1:** *"what active orders do I have?"* left out an order on the delivery truck. Follow it through detection,
> a trace-based diagnosis, a product-owner change request, and a versioned SOP increment that the compiler refused to
> ship until every dependent stage was updated.
> **Round 2:** running the new tests on the live model showed the *wrong stage* was answering (two cases passed by
> luck). The fix removed a capability rather than adding more instructions, and also fixed a blind spot in the
> compiler itself.
> **Round 3:** the model still skipped steps the contracts asked for, so the key rules moved into the runtime:
> router mode, a grounding check, and single-turn stages, each declared in the contract and enforced on every reply.
>
> ### ⚖️ [ICM vs LangGraph RAG: one policy change, two architectures](docs/CASE-STUDY-ICM-vs-RAG.md)
> The same customer feedback ("Gold members should be able to cancel until it ships") applied to both systems.
> **RAG was cheaper to change, ICM was cheaper to verify:** a naive RAG re-index retrieved stale policy for 7 of 18
> queries, while ICM's compiler named every affected stage and caught a rule no stage would have loaded.
>
> **Also:** [Agentic ICM vs RAG: architecture diagrams and comparison](docs/AGENTIC-VS-RAG.md)

## Quick start

You need Python 3.11+, Node 20+, and either [Ollama](https://ollama.com) (free, local) or an Anthropic API key.

**Windows (PowerShell)**, from the project folder:
```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1        # once
ollama pull qwen2.5:14b                                     # once; qwen2.5:7b for GPUs with 12 GB or less
powershell -ExecutionPolicy Bypass -File .\start-all.ps1    # each time (-Model qwen2.5:7b, -Reseed)
```

**macOS / Linux:**
```bash
./setup.sh && ollama pull qwen2.5:14b                       # once
ollama serve                                                # separate terminal, if Ollama isn't already running
./start-all.sh                                              # each time
```

Then open **http://localhost:5173**. To use Claude instead of a local model, set `ANTHROPIC_API_KEY` before starting.

## Docs

| Doc | Read it for |
|---|---|
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Step-by-step setup (including by hand), choosing a model for your GPU, what to try, environment variables, **troubleshooting** (Ollama port/context issues, the PowerShell npm block, …) |
| [SELF-IMPROVEMENT.md](SELF-IMPROVEMENT.md) | The CR-0001 walkthrough: the improvement loop, step by step, with every artifact and command |
| [docs/AGENTIC-VS-RAG.md](docs/AGENTIC-VS-RAG.md) | Mermaid architecture diagrams of this build vs a RAG chatbot, a side-by-side comparison, and how to combine them |
| [docs/CASE-STUDY-ICM-vs-RAG.md](docs/CASE-STUDY-ICM-vs-RAG.md) | The ICM vs LangGraph RAG case study: setup, baseline measurements, round 4 on both systems, findings |
| [rag/README.md](rag/README.md) | The LangGraph RAG build: architecture diagram, components, commands |
| [docs/BENCHMARK-PLAN.md](docs/BENCHMARK-PLAN.md) | The benchmark criteria set in advance: metrics, the round-4 protocol, decisions |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the ICM workspace, stage contracts, runtime loop and safety guards work; the SOP/API → ICM compiler; worked examples of changing an SOP or exposing a new API |
| `icm/_build/trace-report.md` | Which SOP steps each stage covers (generated) |
| http://localhost:8001/docs … 8004 | Live API docs for each service |

## In one paragraph

`tools/sop_to_icm.py` turns the Word SOPs into section-addressable Markdown, and the services' OpenAPI specs into a
manifest of **read tools** and **write actions**. It then checks that every SOP procedure step is covered by a stage
contract, and that no stage cites an outdated SOP version. At runtime, the agent loads only the files and sections
the current stage's contract lists, offers only that stage's tools, and can only *propose* changes. A change runs only
when the customer clicks **Confirm**. The inspector panel beside the chat shows all of it live.

## Test and improve

```bash
python -m services.run_services --reseed     # in one terminal (evals assume fresh data)
cd agent
npm run smoke        # runtime test: cancel flow with a scripted model (no GPU or key needed)
npm run test:guards  # round-3 guards: replays the live failure patterns and checks they're corrected
npm run test:llm     # local-model adapter: context size sent, cut-off prompts flagged (no GPU)
npm run eval -- --system rag --runs 3     # same golden cases against the LangGraph RAG agent
npm run repro        # replays the CR-0001 miss and shows the golden case catching it
npm run testset -- --runs 3               # 10 customer questions on both agents -> Benchmark tab
npm run test:bench   # checks the benchmark's own grading (no GPU)
npm run eval         # golden conversations against your configured model -> improve/evals/results/
cd .. && python tools/triage.py              # scan conversation runs for misses -> improve/triage-report.md
python tools/sop_to_icm.py check             # SOP coverage + version drift + unloaded rules + tool/role consistency
python -m rag.tests.test_graph               # RAG wiring test (scripted model)
python -m rag.tests.test_settings            # both agents ask Ollama for the same setup (no GPU, no services)
python -m rag.eval_retrieval                 # RAG retrieval quality: recall@k, stale exposure
python tools/compare_bench.py                # ICM vs RAG benchmark table
```
On Windows, use `npm.cmd` if PowerShell blocks `npm` (see the runbook).
