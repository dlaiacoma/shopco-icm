"""Hybrid retriever: BM25 (rank_bm25) + Chroma vectors, fused with reciprocal rank fusion (RRF)."""
import json
import re
from functools import lru_cache

from langchain_core.callbacks import CallbackManagerForRetrieverRun
from langchain_core.documents import Document
from langchain_core.retrievers import BaseRetriever
from pydantic import ConfigDict
from rank_bm25 import BM25Okapi

from rag import config

_TOKEN = re.compile(r"[a-z0-9]+(?:[-.][a-z0-9]+)*")
STOP = set("a an the of to and or in on for is are be it this that with as at by from your you can our".split())


def tokenize(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in STOP]


@lru_cache(maxsize=1)
def _corpus(fingerprint: str):
    rows = [json.loads(l) for l in config.CHUNKS_FILE.read_text(encoding="utf-8").splitlines() if l.strip()]
    docs = [Document(page_content=r["page_content"], metadata=r["metadata"]) for r in rows]
    return docs, BM25Okapi([tokenize(d.page_content) for d in docs])


def corpus():
    fp = json.loads((config.INDEX_DIR / "manifest.json").read_text())["fingerprint"]
    return _corpus(fp)


class HybridRetriever(BaseRetriever):
    model_config = ConfigDict(arbitrary_types_allowed=True)
    k: int = config.TOP_K
    mode: str = config.RETRIEVER

    def _bm25(self, query: str, n: int) -> list[tuple[Document, float]]:
        docs, bm25 = corpus()
        scores = bm25.get_scores(tokenize(query))
        ranked = sorted(range(len(docs)), key=lambda i: scores[i], reverse=True)[:n]
        return [(docs[i], float(scores[i])) for i in ranked if scores[i] > 0]

    def _vector(self, query: str, n: int) -> list[tuple[Document, float]]:
        from langchain_chroma import Chroma
        from langchain_ollama import OllamaEmbeddings
        store = Chroma(collection_name=config.COLLECTION, persist_directory=str(config.CHROMA_DIR),
                       collection_metadata=config.COLLECTION_METADATA,
                       embedding_function=OllamaEmbeddings(model=config.EMBED_MODEL, base_url=config.OLLAMA_URL))
        # cosine distance -> cosine similarity (1 = identical)
        return [(d, 1 - float(dist)) for d, dist in store.similarity_search_with_score(query, k=n)]

    def _get_relevant_documents(self, query: str, *, run_manager: CallbackManagerForRetrieverRun) -> list[Document]:
        n = self.k * 3
        lists = []
        if self.mode in ("hybrid", "bm25"):
            lists.append(("bm25", self._bm25(query, n)))
        if self.mode in ("hybrid", "vector"):
            try:
                lists.append(("vector", self._vector(query, n)))
            except Exception:  # noqa: BLE001 - no Ollama/embeddings: degrade to BM25
                if self.mode == "vector":
                    raise
        fused: dict[str, dict] = {}
        for name, hits in lists:
            for rank, (d, s) in enumerate(hits):
                f = fused.setdefault(d.metadata["id"], {"doc": d, "rrf": 0.0, "via": {}})
                f["rrf"] += 1 / (60 + rank + 1)
                f["via"][name] = round(s, 3)
        out = sorted(fused.values(), key=lambda f: f["rrf"], reverse=True)[: self.k]
        return [Document(page_content=f["doc"].page_content,
                         metadata={**f["doc"].metadata, "rrf": round(f["rrf"], 4), "via": f["via"]}) for f in out]
