"""Retrieval eval for the RAG system: is the chunk holding the governing rule retrieved, and is any stale
SOP version retrieved?  (ICM needs no equivalent: stages load declared sections, and `check` proves it.)

    python -m rag.eval_retrieval                 # current retriever settings (RAG_RETRIEVER, RAG_TOP_K)
    python -m rag.eval_retrieval --out FILE.md
"""
import argparse
import json
import sys
from pathlib import Path

from rag import config
from rag.ingest import load_sop_documents
from rag.retrieval import HybridRetriever

CASES = config.RAG_DIR / "evals" / "retrieval_cases.json"


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    ap.add_argument("--cases", default=str(CASES))
    a = ap.parse_args(argv)
    current = {d.metadata["doc_id"]: d.metadata["version"] for d in load_sop_documents()}
    cases = json.loads(Path(a.cases).read_text())
    r = HybridRetriever()
    hits = stale_cases = 0
    rr = 0.0
    lines = [f"# Retrieval eval: {config.RETRIEVER}, k={config.TOP_K}", "",
             "| Case | Query | Governing chunk | Rank | Stale versions retrieved |", "|---|---|---|---|---|"]
    for c in cases:
        docs = r.invoke(c["query"])
        exp = c["expect"][0]
        rank = next((i + 1 for i, d in enumerate(docs)
                     if d.metadata["doc_id"] == exp["doc"] and exp["contains"] in d.page_content), None)
        stale = sorted({f'{d.metadata["doc_id"]} v{d.metadata["version"]}' for d in docs
                        if current.get(d.metadata["doc_id"]) not in (None, d.metadata["version"])})
        hits += rank is not None
        rr += 1 / rank if rank else 0
        stale_cases += bool(stale)
        got = ", ".join(d.metadata["id"] for d in docs)
        lines.append(f"| {c['id']} | {c['query']} | {exp['doc']} \"{exp['contains'][:28]}\" | "
                     f"{rank if rank else '❌ miss'} | {', '.join(stale) or '—'} |")
        print(f"{'HIT ' if rank else 'MISS'} {c['id']:18s} rank={rank or '-'}  stale={stale or '-'}  got: {got}")
    n = len(cases)
    summary = (f"recall@{config.TOP_K} {hits}/{n} ({hits / n:.0%}) · MRR {rr / n:.2f} · "
               f"stale exposure {stale_cases}/{n} queries")
    lines[1:1] = ["", f"**{summary}**", ""]
    print("\n" + summary)
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text("\n".join(lines) + "\n")
        print(f"report -> {a.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
