"""A RAG chat session: one LangGraph thread per conversation, plus a trace in the same format as the ICM
runtime (icm/runs/*/trace.jsonl), so tools/triage.py and the eval harness work on both systems."""
import json
import secrets
from datetime import date, datetime, timezone
from typing import Any

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.types import Command

from rag import config
from rag.graph import AGENTS, build_graph
from rag.tools import build_tools

SESSIONS: dict[str, "Session"] = {}


def make_model():
    if config.PROVIDER == "anthropic":
        from langchain_anthropic import ChatAnthropic
        return ChatAnthropic(model=config.ANTHROPIC_MODEL, max_tokens=1200, temperature=0.2)
    from langchain_ollama import ChatOllama
    return ChatOllama(model=config.LOCAL_MODEL, base_url=config.OLLAMA_URL, temperature=0.2,
                      num_ctx=config.NUM_CTX, num_predict=config.MAX_OUTPUT, keep_alive=config.KEEP_ALIVE)


class _Usage(BaseCallbackHandler):
    def __init__(self, session: "Session"):
        self.s = session
        self.chars: dict = {}

    def on_chat_model_start(self, serialized, messages, *, run_id=None, **kwargs: Any) -> None:
        self.chars[run_id] = sum(len(str(m.content)) for batch in messages for m in batch)

    def on_llm_end(self, response, *, run_id=None, **kwargs: Any) -> None:
        try:
            msg = response.generations[0][0].message
            u = getattr(msg, "usage_metadata", None) or {}
            read = u.get("input_tokens", 0)
            usage = {"input_tokens": read, "output_tokens": u.get("output_tokens", 0)}
            load = (getattr(msg, "response_metadata", None) or {}).get("load_duration")
            if load is not None:
                usage["load_ms"] = round(load / 1e6)
            # Same two signs of a cut-off prompt as agent/src/llm.ts: far fewer tokens read than sent, or a full window.
            sent = self.chars.pop(run_id, 0)
            full = config.PROVIDER == "local" and read + usage["output_tokens"] >= config.NUM_CTX
            if read and (read < 0.7 * sent / 4 or full):
                usage["truncated"] = True
            self.s.log("llm", usage=usage)
        except Exception:  # noqa: BLE001
            self.s.log("llm", usage=None)


class Session:
    def __init__(self, customer: dict, model=None, retriever=None):
        self.id = f"{date.today().isoformat()}-{customer['id']}-{secrets.token_hex(3)}"
        self.customer = customer
        self.run_dir = config.RUNS_DIR / self.id
        self.run_dir.mkdir(parents=True, exist_ok=True)
        self.stage = "supervisor"
        self.visited: list[dict] = []
        self.trace: list[dict] = []
        self.turn_trace: list[dict] = []
        self.pending: dict | None = None
        self.proposals: list[dict] = []
        self.last_chunks: list[dict] = []
        self.config = {"configurable": {"thread_id": self.id}, "callbacks": [_Usage(self)], "recursion_limit": 30}
        self.graph = build_graph(model or make_model(), build_tools(customer["id"], self.log), customer, self.log, retriever)
        SESSIONS[self.id] = self

    # ---------------------------------------------------------------- trace
    def log(self, type_: str, **data):
        if type_ == "route":
            self.stage = data["to"] if data["to"] != "respond" else "supervisor"
            if not self.visited or self.visited[-1]["stage"] != self.stage:
                self.visited.append({"stage": self.stage, "at": _now()})
        if type_ == "retrieval":
            self.last_chunks = data["chunks"]
        ev = {"t": _now(), "type": type_, "stage": self.stage, **data}
        light = {k: v for k, v in ev.items() if k != "result"}
        self.trace.append(light)
        self.turn_trace.append(light)
        with open(self.run_dir / "trace.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(ev, default=str) + "\n")

    def _transcript(self, who: str, text: str):
        with open(self.run_dir / "transcript.md", "a", encoding="utf-8") as f:
            f.write(f"**{who}** [{self.stage}] {_now()}\n\n{text}\n\n")

    # ---------------------------------------------------------------- turns
    def _run(self, payload) -> dict:
        before = len(self.graph.get_state(self.config).values.get("messages", []))
        result = self.graph.invoke(payload, self.config)
        msgs = result.get("messages", [])[before:]
        replies = []
        for m in msgs:
            if isinstance(m, AIMessage):
                text = m.content if isinstance(m.content, str) else " ".join(
                    p.get("text", "") for p in m.content if isinstance(p, dict))
                if text.strip():
                    replies.append(text.strip())
                    self.log("reply", text=text.strip())
                    self._transcript("assistant", text.strip())
        interrupts = result.get("__interrupt__") or []
        self.pending = None
        if interrupts:
            p = {"id": f"a{len(self.proposals) + 1}", **interrupts[0].value, "stage": self.stage, "status": "pending"}
            self.proposals.append(p)
            self.pending = p
        return self._result(replies)

    def turn(self, text: str) -> dict:
        self.turn_trace = []
        self.log("user", text=text)
        self._transcript("customer", text)
        return self._run({"messages": [HumanMessage(text)]})

    def decide(self, aid: str, decision: str) -> dict:
        if not self.pending or self.pending["id"] != aid:
            raise KeyError(f"No pending action {aid}")
        self.turn_trace = []
        p = self.pending
        p["status"] = "confirmed" if decision == "confirm" else "declined"
        self.log("event", text=f"[EVENT] customer {p['status'].upper()} {p['action']}")
        out = self._run(Command(resume={"decision": decision}))
        out["proposal"] = p
        return out

    def feedback(self, rating: str, reply: str, comment: str | None):
        entry = {"t": _now(), "stage": self.stage, "customer": self.customer["id"], "rating": rating,
                 "reply": reply, "comment": comment}
        with open(self.run_dir / "feedback.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")
        return entry

    def _result(self, replies: list[str]) -> dict:
        ctx = [{"layer": "SYS", "file": "base rules + role prompt", "scope": "all", "tokens": 330}]
        ctx += [{"layer": "RAG", "file": f"{c['doc_id']} v{c['version']} · chunk {c['id'].split('#')[1]}",
                 "scope": f"rrf {c['rrf']} {c.get('via') or ''}".strip(), "tokens": c["tokens"]} for c in self.last_chunks]
        return {"replies": replies, "stage": self.stage, "pending": self.pending, "trace": self.turn_trace,
                "context": ctx, "completed": self.visited, "files": sorted(p.name for p in self.run_dir.iterdir())}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


STAGES = ["supervisor", *AGENTS]
