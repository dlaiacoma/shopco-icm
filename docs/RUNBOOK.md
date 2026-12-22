# Runbook: set up, run and try out ShopCo

This walks through everything from a fresh unzip to a working chatbot. Windows (PowerShell) comes first, with macOS/Linux after it. The [troubleshooting](#troubleshooting) section collects the errors you're likely to hit.

---

## 0. Prerequisites

| Need | Version | Get it |
|---|---|---|
| Python | 3.11+ | python.org. On Windows, tick **"Add python.exe to PATH"** in the installer |
| Node.js | 20+ | nodejs.org (LTS) |
| A model for the Assistant tab | — | **Either** Ollama (free, local) **or** an Anthropic API key (paid) |

The four legacy tabs need only Python and Node. Only the **✦ Assistant (ICM)** tab needs a model.

### Choosing a model

| Option | Cost | Setup | Quality |
|---|---|---|---|
| **Ollama + `qwen2.5:14b`** (default) | Free | Install Ollama from ollama.com, then `ollama pull qwen2.5:14b` (9 GB) | Good. It occasionally skips an SOP follow-up step |
| **Ollama + `qwen2.5:7b`** | Free | `ollama pull qwen2.5:7b` (4.7 GB) | Faster, and a bit less reliable at following the stage contracts |
| **Claude** | Pay-as-you-go | Create a key at console.anthropic.com → API Keys | Best at following the stage contracts |

**GPU sizing for the local models** (at the 16k context the ICM prompts need):

| GPU memory | Use | Why |
|---|---|---|
| 16 GB or more | `qwen2.5:14b` | Fits entirely on the GPU |
| 12 GB (e.g. RTX 4070 Ti) | `qwen2.5:14b` works but is partly on CPU, so slower. `qwen2.5:7b` is fully on GPU, so fast | 14b ≈ 9 GB of weights + ~3 GB of context cache |
| 8 GB | `qwen2.5:7b` | ≈ 4.7 GB of weights + ~1 GB of context cache |
| No GPU | `qwen2.5:7b` on CPU (slow) or Claude | |

The agent picks its provider automatically: **Claude if `ANTHROPIC_API_KEY` is set, otherwise the local model.**

---

## 1. One-time setup (Windows)

Unzip the project, for example to `C:\Users\<you>\Projects\shopco`, open PowerShell there, and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1
```

The script:
1. installs the Python packages (`services\requirements.txt`);
2. runs `npm install` in `agent\` and `ui\`;
3. creates the dummy database (`data\shop.db`);
4. if Ollama is installed, tells you if no Qwen model has been pulled.

<details><summary>Doing the same thing by hand</summary>

Windows blocks `npm` in PowerShell by default ("running scripts is disabled"). Either run
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or type `npm.cmd` wherever these docs say `npm`.

```powershell
cd C:\Users\<you>\Projects\shopco
pip install -r services\requirements.txt
cd agent; npm install; cd ..
cd ui;    npm install; cd ..
python -m services.seed
ollama pull qwen2.5:14b                   # or qwen2.5:7b
```
</details>

### Context window: nothing to set

Both agents ask Ollama for an **8,192-token** window with every request (CR-0008), so `OLLAMA_CONTEXT_LENGTH` no longer matters and Ollama needs no restart. 8,192 is meant to keep qwen2.5:14b fully on a 12 GB GPU; at 16,384 part of it ran on the CPU.

| Variable | Default | Meaning |
|---|---|---|
| `LOCAL_NUM_CTX` | `8192` | Context window for **both** agents. Set it before starting them, and always to the same value for both, or Ollama reloads the model every time they alternate |
| `LOCAL_KEEP_ALIVE` | `30m` | How long Ollama keeps the chat model loaded |
| `RAG_EMBED_NUM_GPU` | `0` | GPU layers for the embedding model. 0 runs it on the CPU, so it doesn't compete with the chat model |

If an agent isn't using Ollama (LM Studio, llama.cpp, vLLM), set `LOCAL_LLM_URL` to that server's `.../v1` address and set the context size in that server.

## 1b. One-time setup (macOS / Linux)

```bash
./setup.sh
ollama pull qwen2.5:14b                       # if using a local model
```

---

## 2. Run it

### Windows: one command

```powershell
powershell -ExecutionPolicy Bypass -File .\start-all.ps1
```

| Option | Effect |
|---|---|
| `-Model qwen2.5:7b` | Use a different local model (must match a name in `ollama list`) |
| `-Reseed` | Reset the dummy data before starting |

This opens three windows (**ShopCo services**, **ShopCo ICM agent**, **ShopCo UI**) and then your browser at http://localhost:5173. To stop, close the three windows.

<details><summary>Starting the three parts by hand (three PowerShell windows)</summary>

(Use `npm.cmd` in place of `npm` if you haven't changed the execution policy.)

```powershell
# Window 1: services (ports 8001–8004)
cd C:\Users\<you>\Projects\shopco
python -m services.run_services              # add --reseed to reset data

# Window 2: ICM agent (port 8787)
cd C:\Users\<you>\Projects\shopco\agent
$env:LOCAL_MODEL = "qwen2.5:14b"             # optional; this is the default
npm start

# Window 3: UI (port 5173)
cd C:\Users\<you>\Projects\shopco\ui
npm run dev
```
</details>

### macOS / Linux

```bash
./start-all.sh            # all three in one terminal; Ctrl+C stops everything
```

### Check that it's working

| Check | Expected |
|---|---|
| Agent window | `ICM agent on http://localhost:8787  provider=local  model=qwen2.5:14b` |
| http://localhost:5173 | Care Console loads with customer **C-1001: Maria Alvarez** selected |
| http://localhost:8001/docs | Swagger page for the Address Service (likewise 8002, 8003, 8004) |
| `ollama ps` after your first chat message | Model listed, **CONTEXT 8192**, ideally **100% GPU**. It should stay the same model instance when you use the Compare tab |

---

## 3. Things to try

### Legacy Care Console (tabs 1–4)

| Tab | Try |
|---|---|
| Addresses | Add `221 River St, Hoboken, NJ 07030`, then **Validate**. It says NEEDS_UNIT. Add `5C` and validate again, and Save becomes available |
| Order Status | Click any order to see items, totals and status history |
| Tracking | Switch to **C-1003 Priya** and track **SO-240205**, which shows a weather EXCEPTION scan |
| Order Management | **SO-240288** → Change ship-to → `9 elm court, Glen Rock, NJ 07450` → CORRECTED to Ridgewood → "Customer confirmed. Use this" → Validate → Update |

### Assistant (ICM)

| Customer | Say | What it exercises |
|---|---|---|
| C-1001 Maria | "I moved, update my address to 221 River St, Hoboken NJ 07030" | Unit-number prompt, re-validation, confirm card, then the offer to re-address open orders |
| C-1001 Maria | "Cancel my rain jacket order" | Eligibility check, reason, cancel card |
| C-1001 Maria | "Make it 2 daypacks on my newest order" | PLACED-only quantity change, new total |
| C-1001 Maria | "Where are my running shoes?" | Tracking with carrier link and ETA |
| C-1003 Priya | "Why is my sleeping pad late?" | EXCEPTION handling, no over-promising |
| C-1003 Priya | "Cancel SO-240270" | Refusal for a PACKED order, with the SOP-400 §3 alternative |
| C-1002 James | "Send SO-240301 to 9 Elm Court, Glen Rock NJ 07450" | CORRECTED address, confirm, ship-to card |
| Any | "What's the status of SO-240301?" (another customer's order) | Ownership guard: "not found on your account" |
| Any | "Can I get a refund?" | Out-of-scope referral to Customer Care |

### ⇄ Compare (both assistants at once)

Needs both agents running (`start-all.ps1` starts them). Type one question, and the ICM agent and the LangGraph RAG agent answer it **at the same time**, side by side. Each answer shows:
- time to answer;
- the path taken (ICM stages, or supervisor → agent);
- model calls, input tokens and context tokens;
- tool calls and any runtime guards that fired.

An agreement bar under each question compares the facts: which order numbers each answer names and which action each proposed. Both systems write to the **same demo data**, so when both propose a change, confirm it in one column only.

Good questions to compare: "What active orders do I have?" (CR-0001), "Where are my running shoes?" (retrieval miss), "Please cancel SO-240270" as Priya (Gold, CR-0006) vs "Please cancel SO-240298" as Tom (Standard).

### The ICM inspector (right-hand panel)

- **Pipeline:** the current stage is highlighted and completed stages are green. Click one to read its contract.
- **Context loaded:** every file the model was given for the current stage, by layer (L0–L4), section scope and token count. Click a file to see its contents.
- **Activity:** stage changes, each tool call with its inputs, denied tools and proposals.
- **Run folder:** what each stage saved (`output.json`), plus `actions.jsonl` and `transcript.md`. These are also on disk in `icm\runs\<session>\`.

After a confirmed change, check the legacy **Order Status** tab. The status history shows the change made by `chatbot:user-confirmed`.

---

## 3b. The LangGraph RAG comparison system

`setup.ps1` installs it and `start-all.ps1` starts it (window "ShopCo RAG agent"). By hand:

```powershell
pip install -r rag\requirements.txt
ollama pull nomic-embed-text                 # embeddings for hybrid retrieval (optional: BM25 works without)
python -m rag.ingest                         # build the index from sops\*.docx (re-run after any SOP change)
python -m rag.server                         # :8788, used by the "✦ Assistant (RAG)" tab
```

| Task | How |
|---|---|
| Benchmark both systems | `cd agent; npm.cmd run eval -- --system icm --runs 3` then `-- --system rag --runs 3`, then `python tools\compare_bench.py` |
| Retrieval quality | `python -m rag.eval_retrieval` (`$env:RAG_TOP_K`, `$env:RAG_RETRIEVER = "bm25"\|"vector"\|"hybrid"`) |
| After changing an SOP | `python -m rag.ingest` (upsert). `--mode append` reproduces the stale-version problem from CR-0006 |
| Triage RAG conversations | `python tools\triage.py (Get-ChildItem rag\runs -Directory).FullName` |

## 4. Everyday tasks

| Task | How |
|---|---|
| Reset dummy data | Restart services with `--reseed` (or `start-all.ps1 -Reseed`) |
| Start a fresh chat | **New conversation** button. Changing customer also starts one |
| Switch to Claude | `$env:ANTHROPIC_API_KEY = "sk-ant-..."` in the agent window, then `npm start`. Optional: `$env:ANTHROPIC_MODEL` |
| Switch local model | `$env:LOCAL_MODEL = "qwen2.5:7b"` in the agent window, then `npm start` |
| Use LM Studio instead of Ollama | Start LM Studio's server, then `$env:LOCAL_LLM_URL = "http://localhost:1234/v1"` and `$env:LOCAL_MODEL = "<model id>"` |
| Run the automated test | Services running, then `cd agent; npm run smoke` |
| Give feedback on a reply | Hover a bot message in the Assistant and click 👍 or 👎 (👎 asks for an optional comment). Saved to `icm\runs\<session>\feedback.jsonl` |
| Find conversations that went wrong | `python tools\triage.py`, which writes `improve\triage-report.md` |
| Run the golden evals | Reseed the services, then `cd agent; npm run eval`, which writes `improve\evals\results\…md` |
| Replay the CR-0001 example | `cd agent; npm run repro` |
| Test the runtime guards | `cd agent; npm run test:guards` |
| Walk through the improvement loop | [SELF-IMPROVEMENT.md](../SELF-IMPROVEMENT.md) |
| Read the SOPs | `sops\*.docx` |
| See SOP coverage | `icm\_build\trace-report.md` (regenerate with `python tools\sop_to_icm.py check`) |

### Agent environment variables

| Variable | Default | Meaning |
|---|---|---|
| `LLM_PROVIDER` | `anthropic` if a key is set, else `local` | Force a provider |
| `LOCAL_MODEL` | `qwen2.5:14b` | Local model name (as in `ollama list`) |
| `LOCAL_LLM_URL` | `http://localhost:11434/v1` | Any OpenAI-compatible endpoint |
| `ANTHROPIC_API_KEY` | — | Enables Claude |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Claude model |
| `AGENT_PORT` | `8787` | Agent port (the UI proxy expects 8787) |
| `ADDRESS_SVC_URL` etc. | `http://localhost:800x` | Service locations |

---

## 5. Changing the SOPs or APIs and recompiling the ICM

See [ARCHITECTURE.md](ARCHITECTURE.md#extending-it) for worked examples. In short:

```powershell
# SOP content lives in tools\sop_content.js (it stands in for the real Word files)
cd tools; npm install; node build_sops.js; cd ..    # regenerate sops\*.docx
python tools\sop_to_icm.py all                      # ingest + apis + check
# then restart the agent window
```

If you change an SOP's version, `check` reports **DRIFT** on every stage that cites the old version. If you add a procedure step, it reports **NOT COVERED** until a stage cites it or it's listed as an exclusion in `tools\coverage.json`.

---

## Benchmark tab

**▤ Benchmark** asks both agents the same 10 customer questions, one agent at a time, and compares answers, time, tokens and estimated cost.

1. Use fresh demo data: `.\start-all.ps1 -Reseed`. The run refuses to start if the orders it needs have changed.
2. Open **Benchmark**, choose *Ask once* or *Ask 3 times*, and press **Run benchmark**. Don't chat with the agents while it runs.
3. Open any question to read both conversations and see why an answer passed or failed.

- **Questions and expected answers:** `improve/evals/testset/questions.json`. Edit the file to change them.
- **Results:** one file per run in `improve/benchmarks/testset/`.
- **Follow-ups:** if the first answer falls short, the customer sends one scripted follow-up. "Solved after a follow-up" means that second message was needed.
- **Grading** is automatic and looks for facts or the right confirmation card. It can't judge tone, so read the answers too.
- Nothing is changed in the shop: a change only gets as far as its confirmation card.
- **Cost** is an estimate: the local model's token counts at Claude's list prices from 2026-12-21, without prompt caching.
- Command line: `cd agent; npm.cmd run testset -- --runs 3`

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `ollama serve` → `bind: Only one usage of each socket address` | The Ollama tray app is already serving on port 11434 | `Get-Process ollama* \| Stop-Process -Force` and run serve again, or just keep using the tray app |
| `ollama serve` log says `total blobs: 0` but you pulled a model | That log line isn't reliable | Trust `ollama list`. If the model is listed, you're fine |
| `ollama ps` shows a CONTEXT other than 8192 | An agent from before CR-0008 is still running, or `LOCAL_NUM_CTX` is set | Restart both agent windows |
| `! The prompt didn't fit the context window` in an agent window, or `prompt_truncated` in triage | A long conversation outgrew the window, so the model lost part of its instructions | Start a new conversation, or set `LOCAL_NUM_CTX` higher for both agents (slower on 12 GB) |
| `ollama ps` shows a split like `25%/75% CPU/GPU` | The model plus context doesn't fit in GPU memory | Works but is slow. Switch to `qwen2.5:7b` (`-Model qwen2.5:7b`) |
| `npm : File C:\Program Files\nodejs\npm.ps1 cannot be loaded because running scripts is disabled` | PowerShell's execution policy blocks `npm.ps1` | One-time: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (answer Y). Or type `npm.cmd` in place of `npm` (`npm.cmd install`, `npm.cmd start`, `npm.cmd run dev`). The project's `.ps1` scripts already use `npm.cmd` |
| `running scripts is disabled on this system` when running `setup.ps1` / `start-all.ps1` | Same execution policy | Run them as `powershell -ExecutionPolicy Bypass -File .\script.ps1`, or set `RemoteSigned` as above |
| `Python was not found; run without arguments to install from the Microsoft Store` (or `python` opens the Store) | `python` resolves to the Windows Store stub because Python's folder isn't on PATH (`pip` may still work, since only its Scripts folder is) | Quick: run `& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m services.run_services` (adjust the version), or `py -m …`. Permanent: add `%LOCALAPPDATA%\Programs\Python\Python312` to your user PATH and turn off **python.exe / python3.exe** under Settings → Apps → Advanced app settings → App execution aliases. `setup.ps1` and `start-all.ps1` find the real Python automatically |
| Browser loads but Vite logs `http proxy error … ECONNREFUSED`, and the legacy UI shows "Can't reach the services" | Services aren't running (often the Python problem above: the services window failed) | Check the **ShopCo services** window, or run the services directly in a window to see the error. `Invoke-RestMethod http://localhost:8001/health` should return `ok` |
| Legacy UI shows "Can't reach the services" | Services window not running | Start it (`python -m services.run_services`) |
| `[Errno 10048]` / address in use on 8001–8004 | An old services window is still running | Close it, or `Get-Process python \| Stop-Process` |
| Assistant: "Agent server not reachable" | Agent window not running, or crashed | Start it (`cd agent; npm start`) and read its output |
| RAG tab: "RAG agent not reachable" / "No RAG index yet" | RAG server not running, or never ingested | `python -m rag.ingest`, then `python -m rag.server` |
| `rag.ingest` prints `vectors SKIPPED` | Ollama isn't running or `nomic-embed-text` isn't pulled | `ollama pull nomic-embed-text`, then re-run. Until then, retrieval runs on BM25 only |
| Assistant: `Local model error 404 … model not found` | `LOCAL_MODEL` doesn't match an installed model | Run `ollama list` and set `LOCAL_MODEL` to the exact name |
| Assistant: `Local model error … ECONNREFUSED` | Ollama isn't running | Start the tray app or `ollama serve` |
| Assistant: "Unknown session" | The agent restarted, which clears sessions held in memory | Click **New conversation** |
| Assistant replies but skips steps or ignores rules | Context truncated, or the model is too small | Look for `prompt_truncated` in `python tools/triage.py`. Try `qwen2.5:14b` or Claude |
| Assistant stuck with input disabled | A confirmation card is waiting | Click **Confirm** or **Decline** on the card |
| An order "can't be changed" when you expected it to be | You changed it earlier in this session | Reseed the data (§4) |
