"""End-to-end test of the RAG graph with a scripted model against the live services.
    python -m rag.tests.test_graph      (services running, freshly seeded; index built)"""
import httpx
from langchain_core.messages import AIMessage, SystemMessage, ToolMessage

from rag.retrieval import HybridRetriever
from rag.session import Session
from rag.testing import ScriptedChatModel, call, route

cust = httpx.get("http://localhost:8001/customers/C-1001").json()
seen = {}


def sys_text(msgs):
    return next((m.content for m in msgs if isinstance(m, SystemMessage)), "")


steps = [
    lambda m: route("order_changes_agent"),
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
    lambda m: route("order_status_agent"),
    lambda m: call("get_order", {"order_id": "SO-240301"}),
    lambda m: (seen.__setitem__("own", m[-1].content), AIMessage("I can't find that order on your account."))[1],
]), retriever=HybridRetriever(mode="bm25"))
s2.turn("status of SO-240301?")
assert "not found on this customer's account" in seen["own"]
print("ok  ownership guard: another customer's order is refused")

# CR-0007: a greeting is answered by the supervisor itself (structured router, next=respond)
s3 = Session(cust, model=ScriptedChatModel(steps=[lambda m: route("respond", "Hi Maria! How can I help?")]),
             retriever=HybridRetriever(mode="bm25"))
r3 = s3.turn("hi")
assert r3["replies"] == ["Hi Maria! How can I help?"] and r3["stage"] == "supervisor", r3
assert not any(e["type"] == "retrieval" for e in s3.trace), "no retrieval or specialist call for a greeting"
print("ok  CR-0007: greeting answered by the supervisor (structured output), no retrieval")

# CR-0007: unusable router output still falls back, and the fallback is logged for triage
s4 = Session(cust, model=ScriptedChatModel(steps=[
    lambda m: AIMessage('route(next="respond")'),                       # not valid JSON for the schema
    lambda m: AIMessage("Hello Maria! How can I help you today?"),
]), retriever=HybridRetriever(mode="bm25"))
s4.turn("hi")
fb = [e for e in s4.trace if e["type"] == "route_fallback"]
assert fb and fb[0]["router_mode"] == "structured", s4.trace
print("ok  CR-0007: unusable router output → route_fallback logged (router_mode=structured)")

# Claude path: tool-calling router still works
from rag.graph import build_graph  # noqa: E402
from rag.tools import build_tools  # noqa: E402
s5 = Session(cust, model=ScriptedChatModel(steps=[lambda m: call("route", {"next": "respond", "reply": "Hi!"})]),
             retriever=HybridRetriever(mode="bm25"))
s5.graph = build_graph(ScriptedChatModel(steps=[lambda m: call("route", {"next": "respond", "reply": "Hi!"})]),
                       build_tools(cust["id"], s5.log), cust, s5.log, HybridRetriever(mode="bm25"), router_mode="tools")
assert s5.turn("hi")["replies"] == ["Hi!"]
print("ok  router_mode=tools (Claude) still routes via the route tool")
print("RAG GRAPH TEST PASSED")
