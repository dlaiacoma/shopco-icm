# rag/: the LangGraph multi-agent RAG comparison system

A conventional, production-style RAG agent built to benchmark against the ICM agent. **Same model, same services,
same tool manifest, same confirm-before-write safety, same eval cases.** Only the knowledge access and the
orchestration differ.

```mermaid
flowchart LR
  Q["Customer message"] --> SUP["supervisor<br/>(RouteDecision, JSON schema)"]
  SUP --> OS["order_status_agent"]
  SUP --> TR["tracking_agent"]
  SUP --> OC["order_changes_agent"]
  SUP --> AC["account_agent"]
  SUP -->|"greeting / out of scope"| END(("reply"))
  subgraph SPEC ["each specialist = create_agent (ReAct)"]
    MW["dynamic_prompt middleware:<br/>retrieve top-k SOP chunks<br/>for the question"] --> LLM["LLM + tools"]
  end
  OS & TR & OC & AC -.-> MW
  RET[("Hybrid retriever<br/>BM25 + Chroma (nomic-embed-text)<br/>reciprocal rank fusion")] --> MW
  LLM -->|"write tool"| INT["LangGraph interrupt()<br/>→ Confirm card → resume"]
```

| Piece | File | Stack |
|---|---|---|
| Ingestion | `ingest.py` | Word SOPs → `RecursiveCharacterTextSplitter` (900/150) with contextual headers → Chroma (cosine) + `chunks.jsonl`. `--mode upsert` (default) or `append` |
| Retrieval | `retrieval.py` | `BaseRetriever`: BM25 (`rank_bm25`) + Chroma vectors, RRF fusion. `RAG_RETRIEVER=hybrid\|bm25\|vector`, `RAG_TOP_K` (default 6) |
| Tools | `tools.py` | `StructuredTool`s generated from `icm/shared/api/tools.json`. `customer_id` injected, ownership-checked. Writes call `interrupt()` |
| Agents | `graph.py` | LangGraph `StateGraph`: supervisor (structured `RouteDecision`, JSON-schema constrained with Ollama; `RAG_ROUTER=structured\|tools`) + 4 `langchain.agents.create_agent` specialists, shared `InMemorySaver` thread memory |
| Session + trace | `session.py` | `trace.jsonl` in the same format as ICM, so `tools/triage.py` and the eval harness work unchanged |
| API | `server.py` | FastAPI on :8788 (`/rag/...`), same shape as the ICM agent's API |
| Tests | `tests/test_graph.py` | Scripted model (`testing.py`) through route → retrieve → tools → interrupt → confirm → write |
| Retrieval eval | `eval_retrieval.py`, `evals/retrieval_cases.json` | recall@k, MRR, stale-version exposure |

```bash
pip install -r rag/requirements.txt
ollama pull nomic-embed-text          # embeddings (skip for BM25-only)
python -m rag.ingest                  # build the index
python -m rag.server                  # :8788; the UI's "Assistant (RAG)" tab talks to it
python -m rag.tests.test_graph        # wiring test, no GPU needed (services running)
python -m rag.tests.test_settings     # same Ollama setup as the ICM agent
python -m rag.eval_retrieval          # retrieval quality
```
