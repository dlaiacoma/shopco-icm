"""HTTP API for the RAG system (port 8788). Same shape as the ICM agent's API so the UI and the eval
harness can drive either system.   python -m rag.server"""
import json

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

from rag import config
from rag.session import SESSIONS, STAGES, Session

app = FastAPI(title="ShopCo RAG agent (LangGraph)")


class StartIn(BaseModel):
    customer_id: str


class MsgIn(BaseModel):
    text: str


class FeedbackIn(BaseModel):
    rating: str
    reply: str = ""
    comment: str | None = None


def _s(sid: str) -> Session:
    if sid not in SESSIONS:
        raise HTTPException(404, "Unknown session")
    return SESSIONS[sid]


@app.get("/rag/health")
def health():
    manifest = config.INDEX_DIR / "manifest.json"
    idx = json.loads(manifest.read_text()) if manifest.exists() else None
    model = config.ANTHROPIC_MODEL if config.PROVIDER == "anthropic" else config.LOCAL_MODEL
    return {"ok": True, "model": f"{model} · RAG ({config.RETRIEVER}, k={config.TOP_K})", "provider": config.PROVIDER,
            "stages": STAGES, "has_key": True, "index": idx}


@app.post("/rag/sessions")
def start(body: StartIn):
    try:
        r = httpx.get(f"{config.ADDRESS_SVC}/customers/{body.customer_id}", timeout=10)
    except httpx.HTTPError:
        raise HTTPException(503, f"Can't reach the address service at {config.ADDRESS_SVC}")
    if not r.is_success:
        raise HTTPException(404, f"Customer {body.customer_id} not found")
    if not (config.INDEX_DIR / "manifest.json").exists():
        raise HTTPException(503, "No RAG index yet. Run: python -m rag.ingest")
    s = Session(r.json())
    return {"session_id": s.id, "stage": s.stage, "run": f"rag/runs/{s.id}"}


@app.post("/rag/sessions/{sid}/messages")
def message(sid: str, body: MsgIn):
    s = _s(sid)
    if s.pending:
        raise HTTPException(409, "Please confirm or decline the pending change first.")
    try:
        return s.turn(body.text)
    except httpx.ConnectError as e:
        raise HTTPException(503, f"Can't reach a service or the model: {e}")


@app.post("/rag/sessions/{sid}/actions/{aid}/{decision}")
def decide(sid: str, aid: str, decision: str):
    if decision not in ("confirm", "decline"):
        raise HTTPException(400, "decision must be confirm or decline")
    try:
        return _s(sid).decide(aid, decision)
    except KeyError as e:
        raise HTTPException(409, str(e))


@app.post("/rag/sessions/{sid}/feedback")
def feedback(sid: str, body: FeedbackIn):
    return _s(sid).feedback("up" if body.rating == "up" else "down", body.reply, body.comment)


@app.get("/rag/file", response_class=PlainTextResponse)
def file(path: str):
    p = (config.ROOT / path).resolve()
    if not str(p).startswith(str(config.ROOT)) or not p.is_file():
        raise HTTPException(404, "not found")
    return p.read_text(encoding="utf-8")


if __name__ == "__main__":
    print(f"RAG agent (LangGraph) on http://localhost:{config.PORT}  provider={config.PROVIDER} "
          f"retriever={config.RETRIEVER} k={config.TOP_K}")
    uvicorn.run(app, host="127.0.0.1", port=config.PORT, log_level="warning")
