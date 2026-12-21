"""Settings for the RAG system. Same model and services as the ICM agent, so the comparison is fair."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAG_DIR = ROOT / "rag"
INDEX_DIR = Path(os.environ.get("RAG_INDEX_DIR", RAG_DIR / "index"))
CHUNKS_FILE = INDEX_DIR / "chunks.jsonl"          # BM25 corpus + ingest manifest
CHROMA_DIR = INDEX_DIR / "chroma"
COLLECTION = "shopco_sops"
COLLECTION_METADATA = {"hnsw:space": "cosine"}  # CR-0007: cosine (was Chroma's default squared L2)
RUNS_DIR = RAG_DIR / "runs"
SOPS_DIR = ROOT / "sops"
TOOLS_MANIFEST = ROOT / "icm" / "shared" / "api" / "tools.json"  # same tool manifest as ICM

PROVIDER = os.environ.get("LLM_PROVIDER") or ("anthropic" if os.environ.get("ANTHROPIC_API_KEY") else "local")
LOCAL_MODEL = os.environ.get("LOCAL_MODEL", "qwen2.5:14b")
ANTHROPIC_MODEL = os.environ.get("ANTHROPIC_MODEL", "claude-sonnet-5-5")
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434")
EMBED_MODEL = os.environ.get("RAG_EMBED_MODEL", "nomic-embed-text")

# Retrieval: hybrid = BM25 + vector, fused with reciprocal rank fusion.
RETRIEVER = os.environ.get("RAG_RETRIEVER", "hybrid")   # hybrid | bm25 | vector
TOP_K = int(os.environ.get("RAG_TOP_K", "6"))   # v1.1 (CR-0006): 4 -> 6 so SOP-400 §4.6 is retrieved
CHUNK_SIZE = int(os.environ.get("RAG_CHUNK_SIZE", "900"))
CHUNK_OVERLAP = int(os.environ.get("RAG_CHUNK_OVERLAP", "150"))

ADDRESS_SVC = os.environ.get("ADDRESS_SVC_URL", "http://localhost:8001")
ORDER_STATUS_SVC = os.environ.get("ORDER_STATUS_SVC_URL", "http://localhost:8002")
PORT = int(os.environ.get("RAG_PORT", "8788"))
ACTION_ACTOR = "rag-chatbot:user-confirmed"
