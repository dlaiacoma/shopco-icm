"""End-to-end test of the RAG graph with a scripted model against the live services.
    python -m rag.tests.test_graph      (services running, freshly seeded; index built)"""
import httpx
from langchain_core.messages import AIMessage, SystemMessage, ToolMessage

from rag.retrieval import HybridRetriever
from rag.session import Session
from rag.testing import ScriptedChatModel, call

cust = httpx.get("http://localhost:8001/customers/C-1001").json()
seen = {}


def sys_text(msgs):
    return next((m.content for m in msgs if isinstance(m, SystemMessage)), "")


steps = [
    lambda m: call("route", {"next": "order_changes_agent"}),
    lambda m: (seen.__setitem__("prompt", sys_text(m)), call("list_orders", {"open": True}))[1],
    lambda m: (seen.__setitem__("orders", m[-1].content), call("get_eligibility", {"order_id": "SO-240288"}))[1],
    lambda m: call("cancel_order", {"order_id": "SO-240288", "reason": "NO_LONGER_NEEDED",
                                    "summary": "Cancel SO-240288 (rain jacket)"}),
    # after resume: the tool result is in the last message
    lambda m: (seen.__setitem__("write", m[-1].content), AIMessage("Done. SO-240288 is cancelled."))[1],
]
s = Session(cust, model=ScriptedChatModel(steps=steps), retriever=HybridRetriever(mode="bm25"))
r = s.turn("I want to cancel my rain jacket order")
assert r["stage"] == "order_changes_agent", r["stage"]
assert "<company_policies" in seen["prompt"] and "SOP-400" in seen["prompt"], "SOP-400 retrieved into the prompt"
assert "Stormline Rain Jacket" in seen["orders"], "list_orders returned item names"
assert r["pending"] and r["pending"]["action"] == "cancel_order", r["pending"]
assert httpx.get("http://localhost:8002/orders/SO-240288").json()["status"] == "PROCESSING", "nothing written yet"
print("ok  routed → retrieved SOP-400 → looked up → write paused at interrupt:", r["pending"]["summary"])

r2 = s.decide(r["pending"]["id"], "confirm")
order = httpx.get("http://localhost:8002/orders/SO-240288").json()
assert order["status"] == "CANCELLED", order["status"]
hist = httpx.get("http://localhost:8002/orders/SO-240288/history").json()
assert hist[-1]["actor"] == "rag-chatbot:user-confirmed"
assert r2["replies"] == ["Done. SO-240288 is cancelled."], r2["replies"]
types = [e["type"] for e in s.trace]
for t in ["user", "route", "retrieval", "tool", "proposal", "action_executed", "reply", "llm"]:
    assert t in types, t
print("ok  confirm → write executed by", hist[-1]["actor"], "→", r2["replies"][0])

# ownership guard
s2 = Session(cust, model=ScriptedChatModel(steps=[
    lambda m: call("route", {"next": "order_status_agent"}),
    lambda m: call("get_order", {"order_id": "SO-240301"}),
    lambda m: (seen.__setitem__("own", m[-1].content), AIMessage("I can't find that order on your account."))[1],
]), retriever=HybridRetriever(mode="bm25"))
s2.turn("status of SO-240301?")
assert "not found on this customer's account" in seen["own"]
print("ok  ownership guard: another customer's order is refused")
print("RAG GRAPH TEST PASSED")
