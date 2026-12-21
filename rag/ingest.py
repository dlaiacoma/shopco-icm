"""Ingestion: Word SOPs -> chunks -> Chroma (vectors) + chunks.jsonl (BM25).

    python -m rag.ingest                 # upsert by doc_id (default): old chunks of a re-ingested doc are deleted
    python -m rag.ingest --mode append   # naive: add chunks without deleting old ones (shows stale-version risk)
    python -m rag.ingest --bm25-only     # skip embeddings (no Ollama needed)

This is the typical RAG pipeline: load documents, split by size with overlap, prepend a contextual header,
embed, index. Unlike the ICM compiler there is no section addressing, coverage check or drift detection.
"""
import argparse
import hashlib
import json
import sys
from datetime import datetime, timezone

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter

from rag import config


def load_sop_documents() -> list[Document]:
    sys.path.insert(0, str(config.ROOT))
    from tools.sop_to_icm import docx_to_md  # same Word parser as ICM, so both read identical text
    docs = []
    for f in sorted(config.SOPS_DIR.glob("*.docx")):
        meta, body = docx_to_md(f)
        doc_id = meta.get("Document ID") or f.stem.split()[0]
        docs.append(Document(page_content=body, metadata={
            "doc_id": doc_id, "title": meta.get("Title", ""), "version": meta.get("Version", ""),
            "source": f"sops/{f.name}"}))
    return docs


def split(docs: list[Document]) -> list[Document]:
    splitter = RecursiveCharacterTextSplitter(chunk_size=config.CHUNK_SIZE, chunk_overlap=config.CHUNK_OVERLAP,
                                              separators=["\n## ", "\n\n", "\n", ". ", " "])
    chunks = []
    for d in docs:
        for i, piece in enumerate(splitter.split_text(d.page_content)):
            header = f"[{d.metadata['doc_id']} v{d.metadata['version']} | {d.metadata['title']}]\n"
            cid = f"{d.metadata['doc_id']}@{d.metadata['version']}#{i}"
            chunks.append(Document(page_content=header + piece, metadata={**d.metadata, "chunk": i, "id": cid}))
    return chunks


def load_existing() -> list[dict]:
    if not config.CHUNKS_FILE.exists():
        return []
    return [json.loads(l) for l in config.CHUNKS_FILE.read_text(encoding="utf-8").splitlines() if l.strip()]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["upsert", "append"], default="upsert")
    ap.add_argument("--bm25-only", action="store_true")
    a = ap.parse_args(argv)

    new = split(load_sop_documents())
    existing = load_existing()
    new_ids = {c.metadata["id"] for c in new}
    if a.mode == "upsert":
        reingested = {c.metadata["doc_id"] for c in new}
        kept = [e for e in existing if e["metadata"]["doc_id"] not in reingested]
    else:  # append: keep everything, add chunks whose id (doc@version#n) isn't indexed yet
        kept = existing
    kept_ids = {e["metadata"]["id"] for e in kept}
    added = [c for c in new if c.metadata["id"] not in kept_ids]
    rows = kept + [{"page_content": c.page_content, "metadata": c.metadata} for c in added]

    config.INDEX_DIR.mkdir(parents=True, exist_ok=True)
    config.CHUNKS_FILE.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")
    versions = sorted({f"{r['metadata']['doc_id']} v{r['metadata']['version']}" for r in rows})
    stale = [v for v in versions if sum(1 for x in versions if x.split()[0] == v.split()[0]) > 1]

    if not a.bm25_only:
        try:
            from langchain_chroma import Chroma
            from langchain_ollama import OllamaEmbeddings
            emb = OllamaEmbeddings(model=config.EMBED_MODEL, base_url=config.OLLAMA_URL)
            store = Chroma(collection_name=config.COLLECTION, embedding_function=emb,
                           persist_directory=str(config.CHROMA_DIR), collection_metadata=config.COLLECTION_METADATA)
            space = (store._collection.metadata or {}).get("hnsw:space", "l2")
            if space != config.COLLECTION_METADATA["hnsw:space"]:  # distance metric can't change in place: rebuild
                print(f"vectors  collection uses '{space}' distance; rebuilding with cosine")
                store.delete_collection()
                store = Chroma(collection_name=config.COLLECTION, embedding_function=emb,
                               persist_directory=str(config.CHROMA_DIR), collection_metadata=config.COLLECTION_METADATA)
            all_ids = store.get(include=[])["ids"]
            keep = {r["metadata"]["id"] for r in rows}
            if drop := [i for i in all_ids if i not in keep]:
                store.delete(ids=drop)
            todo = [r for r in rows if r["metadata"]["id"] not in set(all_ids)]
            if todo:
                store.add_documents([Document(page_content=r["page_content"], metadata=r["metadata"]) for r in todo],
                                    ids=[r["metadata"]["id"] for r in todo])
            print(f"vectors  {len(keep)} chunks in Chroma ({len(todo)} embedded, {len(drop)} removed)")
        except Exception as e:  # noqa: BLE001
            print(f"vectors  SKIPPED ({e.__class__.__name__}: {str(e)[:120]}). Is Ollama running with "
                  f"'{config.EMBED_MODEL}' pulled? BM25 still works; set RAG_RETRIEVER=bm25.")

    manifest = {"ingested": datetime.now(timezone.utc).isoformat(timespec="seconds"), "mode": a.mode,
                "chunks": len(rows), "added": len(added), "documents": versions, "multiple_versions": stale,
                "fingerprint": hashlib.sha256("".join(sorted(r["metadata"]["id"] for r in rows)).encode()).hexdigest()[:12]}
    (config.INDEX_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2))
    print(f"ingest   mode={a.mode}  {len(rows)} chunks ({len(added)} new) from {len(versions)} doc versions")
    if stale:
        print(f"  ! more than one version indexed for: {', '.join(stale)}  (stale guidance can be retrieved)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
