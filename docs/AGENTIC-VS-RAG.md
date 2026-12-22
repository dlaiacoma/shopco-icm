# Agentic ICM vs RAG: how this build differs from a retrieval-based chatbot

Both approaches put company knowledge in front of a language model. They differ in **how the model gets that knowledge**, **whether it can act**, and **how you find out why it said what it said**.

## Architecture: a typical RAG chatbot

```mermaid
flowchart LR
  subgraph IDX["Offline indexing"]
    D["SOPs, guides, FAQs"] --> C["Split into chunks<br/>(~300-800 tokens)"]
    C --> E["Embed each chunk"]
    E --> V[("Vector store")]
  end

  Q["Customer question"] --> QE["Embed the question"]
  QE -->|"similarity search"| V
  V -->|"top-k chunks<br/>(whatever scored highest)"| P["Prompt =<br/>system prompt + chunks + question"]
  Q --> P
  P --> L["LLM"]
  L --> A["Answer text"]

  classDef store fill:#eef2ff,stroke:#6366f1;
  class V store;
```

- The **question's wording decides which knowledge is loaded**: "active orders" and "orders on the way" can pull different chunks.
- The model **only answers**. Looking up a customer's live orders or changing one needs tools, and adding tools turns it into an agent.
- One prompt shape for every question. No notion of a procedure with steps.

## Architecture: this project (agentic ICM)

```mermaid
flowchart TB
  subgraph COMPILE["Compile time (tools/sop_to_icm.py)"]
    W["Word SOPs<br/>(versioned)"] --> SRC["icm/sources/*.md<br/>section-addressable (§4.1)"]
    OA["Service OpenAPI"] --> TJ["tools.json<br/>read tools + write actions"]
    SRC --> CK{"check:<br/>coverage · drift · roles"}
    TJ --> CK
    ST["Stage contracts<br/>icm/stages/*/CONTEXT.md"] --> CK
  end

  Q["Customer message"] --> RT["ICM runtime"]
  RT -->|"current stage"| SC["Stage contract (L2)<br/>declares inputs, tools, exits"]
  SC -->|"declared inputs only"| CTX["L0 rules + L1 routing + L2<br/>+ scoped SOP sections (L3)<br/>+ prior stage outputs (L4)"]
  CTX --> M["LLM"]
  M -->|"allowed read tools"| SVC[("Order / Address /<br/>Tracking services")]
  M -->|"complete_stage"| RT
  M -->|"propose_action"| CARD["Confirm card"]
  CARD -->|"customer clicks Confirm"| SVC
  M --> ANS["Answer"]
  RT --> RUN[("runs/: trace, outputs,<br/>actions, feedback")]
  SRC -.->|"sections loaded by scope"| CTX
  TJ -.->|"tool definitions"| M
  RUN --> IMP["Triage → change request →<br/>SOP increment → evals"]
  IMP -.->|"new SOP version"| W

  classDef store fill:#eef2ff,stroke:#6366f1;
  classDef human fill:#fff7ed,stroke:#f59e0b;
  class SVC,RUN store;
  class CARD human;
```

- The **stage contract decides which knowledge is loaded**, by SOP section. For a given stage it's the same every time, whatever the wording.
- The model can **look things up** (read tools) and **propose changes** (actions), but only a human click executes a write.
- Work is a **sequence of stages** with typed outputs. Each stage starts with clean context.

## Side by side

| | RAG chatbot | Agentic ICM (this project) |
|---|---|---|
| **How knowledge is chosen** | Similarity search over chunks, at question time | Declared per stage in the contract (`SOP-400 §4.1-4.4`), at authoring time |
| **Determinism** | Varies with wording, the embedding model and chunking | Same files and sections for a given stage. Only the model's reasoning varies |
| **Granularity** | Chunks cut by size, which can split a rule from its condition | SOP sections cut by meaning (§ numbers the authors already use) |
| **Live data** | None by default (static documents) | Read tools on the real services, scoped to the signed-in customer |
| **Taking actions** | Not supported without adding tools | Write actions compiled from OpenAPI. The model proposes, a human confirms, the server executes |
| **Multi-step procedures** | Everything in one prompt. The model has to keep the steps straight itself | Numbered stages with exits, outputs and per-stage tools |
| **Context size** | top-k × chunk size, often 3-8k tokens | ~3-4k input tokens per model call in this project, counting tool definitions and history (~1.7-2.6k of it is stage files). A simple order question takes about three calls |
| **"Why did it say that?"** | Inspect which chunks scored highest for that wording | The run trace names the stage, files, sections, tool calls and outputs |
| **Compliance traceability** | Hard to prove a rule was in context | Every stage cites SOP + version + sections. `check` proves coverage and flags drift |
| **Updating knowledge** | Re-index the changed documents | Change the SOP → recompile → `check` flags every affected stage → review → ship |
| **Authoring cost** | Low: point it at documents | Higher: someone writes the stage contracts (the compiler helps) |
| **Scales to large corpora** | Very well (thousands of documents) | Less well: designed around a known set of procedures |
| **Best at** | Open-ended Q&A over lots of reference material | Repeatable procedures with rules, live data and actions (customer service, ops, claims) |

## The CR-0001 incident under each approach

The [self-improvement case study](../SELF-IMPROVEMENT.md) started with "what active orders do I have?" leaving out an order that was out for delivery.

| | RAG | ICM |
|---|---|---|
| Would it have answered correctly? | **No.** No document defined "active order", and RAG has no live order list unless you add tools | **No.** Same knowledge gap, plus a status filter the model misused |
| Finding the cause | Re-run the query and inspect the retrieved chunks. Results change with wording | Open `trace.jsonl`: stage `10-order-status`, loaded GUIDE-500 §3-4 + SOP-200 §3-4, called `list_orders({"status":"PLACED"})` |
| The fix | Add the definition to a document and re-index. You can't easily prove which answers now see it | Add GUIDE-500 §2.1 + SOP-200 §3.6, then recompile. `check` flagged the two stages citing the old versions, and those contracts now load the new sections |
| Preventing a repeat | Add to a QA set, if one exists | Three new golden eval cases replay the conversation on every future change |

Neither approach can answer what the knowledge doesn't contain. The difference is how quickly you can **see** the gap, **fix it at the source**, and **prove** the fix reached every place that needs it.

## Combining them

They work well together: RAG as a declared input inside a stage, for long-tail reference material too big to author by section (a product catalog, a 2,000-question FAQ).

```mermaid
flowchart LR
  SC["Stage contract<br/>15-product-question"] -->|"L3: SOP sections (declared)"| CTX["Stage context"]
  SC -->|"L3: retrieve(top-3, product_faq)"| VS[("Vector store:<br/>product FAQ")]
  VS --> CTX
  CTX --> M["LLM"]
```

The procedure, permissions and actions stay deterministic in ICM. Only the open-ended reference lookup is retrieved, and the trace records which chunks came back.
