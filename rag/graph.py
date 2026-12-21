"""LangGraph multi-agent RAG: a supervisor routes each customer message to a specialist agent.
Each specialist is a LangChain `create_agent` ReAct agent. A middleware retrieves SOP chunks for the
current question and injects them into its system prompt (classic RAG). All agents share one conversation
memory (LangGraph checkpointer, thread per session).

    START -> supervisor --(route tool)--> order_status_agent | tracking_agent | order_changes_agent | account_agent -> END
                        \\--(respond)--> END   (greetings, out-of-scope)
"""
from datetime import date
from typing import Any, Callable, Literal

from langchain.agents import create_agent
from langchain.agents.middleware import ModelRequest, dynamic_prompt
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_core.tools import StructuredTool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, MessagesState, StateGraph
from langgraph.types import Command

from rag.retrieval import HybridRetriever

AGENTS = {
    "order_status_agent": {
        "role": "Order Status specialist: order status, contents, totals, history, and which orders are open",
        "tools": ["list_orders", "get_order", "get_order_history"]},
    "tracking_agent": {
        "role": "Tracking specialist: where a package is, carrier scans, delivery dates and delivery problems",
        "tools": ["list_orders", "get_order", "get_shipments", "track_package"]},
    "order_changes_agent": {
        "role": "Order Changes specialist: cancelling orders, changing an order's ship-to address, changing quantities",
        "tools": ["list_orders", "get_order", "get_eligibility", "list_cancel_reasons", "list_saved_addresses",
                  "validate_address", "cancel_order", "change_ship_to", "change_quantity"]},
    "account_agent": {
        "role": "Account specialist: adding or changing the customer's saved addresses",
        "tools": ["list_saved_addresses", "validate_address", "list_orders", "add_saved_address", "update_saved_address"]},
}
Route = Literal["order_status_agent", "tracking_agent", "order_changes_agent", "account_agent", "respond"]

BASE_RULES = """Rules (apply always):
1. One signed-in customer only. They're already verified. Never ask for identification. If an order isn't on their account, say you can't find it on their account.
2. Never ask for or accept passwords, card numbers or security codes.
3. Facts come from tools. Never guess a status, date, price or address. Policies come from the retrieved company policies below.
4. Changes (cancel, ship-to, quantity, saved address) use the action tools. The customer then sees a confirmation card and must click Confirm. Don't ask them to type "yes".
5. Plain, warm, brief replies (2 to 5 sentences unless listing items). Plain text, no Markdown.
6. Out of scope (returns, refunds, damaged items, payment, product questions): refer them to Customer Care at 1-800-555-0199 or Help Center → Contact us."""

SUPERVISOR_PROMPT = """You are the ShopCo customer-service supervisor. Route each customer message to ONE specialist by calling the `route` tool:
- order_status_agent: status of an order, what's in it, which orders are open/active/pending
- tracking_agent: where is my order/package/item, tracking, late or missing deliveries
- order_changes_agent: cancel an order, change an order's ship-to address or quantities
- account_agent: add or change saved addresses (moved, new address)
- respond: ONLY for greetings with no request, or out-of-scope requests (then include `reply`; refer out-of-scope to Customer Care at 1-800-555-0199)
Customer: {name} ({cid})."""

ROUTE_TOOL = {
    "type": "function",
    "function": {
        "name": "route",
        "description": "Choose the specialist for the customer's latest message.",
        "parameters": {"type": "object", "required": ["next"], "properties": {
            "next": {"type": "string", "enum": list(AGENTS) + ["respond"]},
            "reply": {"type": "string", "description": "Only when next=respond: the reply to the customer."}}},
    },
}


def _text(m: BaseMessage) -> str:
    return m.content if isinstance(m.content, str) else " ".join(
        p.get("text", "") for p in m.content if isinstance(p, dict))


def build_graph(model, tools: dict[str, StructuredTool], customer: dict, log: Callable[..., None],
                retriever: HybridRetriever | None = None):
    retriever = retriever or HybridRetriever()
    cache: dict[str, list] = {}

    def last_question(messages: list[BaseMessage]) -> str:
        humans = [m for m in messages if isinstance(m, HumanMessage)]
        return _text(humans[-1]) if humans else ""

    def make_agent(name: str, spec: dict):
        @dynamic_prompt
        def rag_prompt(request: ModelRequest) -> str:
            q = last_question(request.messages)
            if q not in cache:  # retrieve once per question, log what came back
                docs = retriever.invoke(q)
                cache[q] = docs
                log("retrieval", agent=name, query=q, chunks=[
                    {"id": d.metadata["id"], "doc_id": d.metadata["doc_id"], "version": d.metadata["version"],
                     "rrf": d.metadata.get("rrf"), "via": d.metadata.get("via"), "tokens": len(d.page_content) // 4}
                    for d in docs])
            policies = "\n\n---\n\n".join(d.page_content for d in cache[q])
            return (f"You are ShopCo's {spec['role']}.\n"
                    f"Customer: {customer['first_name']} {customer['last_name']} ({customer['id']}, {customer['tier']} member, signed in). "
                    f"Today: {date.today():%a, %b %d, %Y}.\n\n{BASE_RULES}\n\n"
                    f"<company_policies retrieved_for=\"{q[:80]}\">\n{policies}\n</company_policies>")

        return create_agent(model, [tools[t] for t in spec["tools"]], middleware=[rag_prompt], name=name)

    workers = {name: make_agent(name, spec) for name, spec in AGENTS.items()}
    router = model.bind_tools([ROUTE_TOOL])

    def supervisor(state: MessagesState) -> Command[Route]:
        sys = SystemMessage(SUPERVISOR_PROMPT.format(name=f"{customer['first_name']} {customer['last_name']}",
                                                     cid=customer["id"]))
        msg: AIMessage = router.invoke([sys, *state["messages"]])
        call = next((c for c in (msg.tool_calls or []) if c["name"] == "route"), None)
        nxt = (call or {}).get("args", {}).get("next")
        if nxt not in AGENTS and nxt != "respond":
            nxt = "order_status_agent"  # model didn't call the tool: fall back to the most common intent
            log("route_fallback", text=_text(msg)[:200])
        log("route", to=nxt)
        if nxt == "respond":
            reply = (call or {}).get("args", {}).get("reply") or _text(msg) or "How can I help you today?"
            return Command(goto=END, update={"messages": [AIMessage(reply, name="supervisor")]})
        return Command(goto=nxt)

    g = StateGraph(MessagesState)
    g.add_node("supervisor", supervisor, destinations=tuple(AGENTS) + (END,))
    for name, agent in workers.items():
        g.add_node(name, agent)
        g.add_edge(name, END)
    g.add_edge(START, "supervisor")
    return g.compile(checkpointer=InMemorySaver())
