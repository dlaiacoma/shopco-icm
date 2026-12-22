"""LangChain tools built from the SAME manifest as the ICM agent (icm/shared/api/tools.json).

Read tools call the services directly. Write actions pause the graph with LangGraph's `interrupt()`.
The customer's Confirm click resumes it, and only then does the HTTP write run (same safety as ICM).
`customer_id` is injected from the session and every `order_id` is ownership-checked, as in ICM.
"""
import json
import os
import time
from typing import Any, Callable

import httpx
from langchain_core.tools import StructuredTool
from langgraph.types import interrupt

from rag import config

CLIENT = httpx.Client(timeout=10)  # one pooled client: opening a new one per call is slow (CR-0008)
MANIFEST = json.loads(config.TOOLS_MANIFEST.read_text())["entries"]
BY_NAME = {e["name"]: e for e in MANIFEST}


def _url(e: dict, params: dict) -> str:
    base = os.environ.get(e["base_url_env"], e["default_url"])
    path = e["path"]
    for k in e["path_params"]:
        path = path.replace("{" + k + "}", str(params.get(k, "")))
    q = {k: params[k] for k in e["query_params"] if params.get(k) not in (None, "")}
    return base + path + (("?" + "&".join(f"{k}={v}" for k, v in q.items())) if q else "")


def http(e: dict, params: dict, actor: str | None = None) -> tuple[bool, int, Any]:
    body = {k: params[k] for k in e["body_params"] if k in params}
    if actor:
        body["actor"] = actor
    r = CLIENT.request(e["method"], _url(e, params), json=body if (body or e["method"] != "GET") else None)
    data = r.json() if r.content else None
    return r.is_success, r.status_code, data if r.is_success else (data or {}).get("detail", data)


def owns(order_id: str, customer_id: str) -> bool:
    r = CLIENT.get(f"{config.ORDER_STATUS_SVC}/orders/{order_id}")
    return r.is_success and r.json().get("customer_id") == customer_id


ACTION_LABEL = {"cancel_order": "Cancel order", "change_ship_to": "Change ship-to address",
                "change_quantity": "Change quantity", "add_saved_address": "Save new address",
                "update_saved_address": "Update saved address"}


def build_tools(customer_id: str, log: Callable[..., None]) -> dict[str, StructuredTool]:
    """All tools for one signed-in customer. `log(type, **data)` writes the shared trace."""
    tools: dict[str, StructuredTool] = {}

    def make(e: dict) -> StructuredTool:
        def run(**kw):
            params = {**kw, "customer_id": customer_id}
            if kw.get("order_id") and not owns(str(kw["order_id"]), customer_id):
                res = {"error": f"Order {kw['order_id']} was not found on this customer's account."}
                log("tool", name=e["name"], input=kw, ok=False, preview=json.dumps(res)[:300], result=json.dumps(res))
                return res
            if e["kind"] == "tool":
                t0 = time.time()
                ok, status, data = http(e, params)
                res = data if ok else {"error": data, "http_status": status}
                log("tool", name=e["name"], input=kw, ok=ok, ms=int((time.time() - t0) * 1000),
                    preview=json.dumps(res)[:300], result=json.dumps(res)[:8000])
                return res
            # WRITE: pause the graph until the customer decides (LangGraph human-in-the-loop).
            proposal = {"action": e["name"], "params": kw, "summary": kw.pop("summary", None) or
                        f"{ACTION_LABEL.get(e['name'], e['name'])}: " + ", ".join(f"{k}={v}" for k, v in kw.items())}
            log("proposal", action=e["name"], params=kw, summary=proposal["summary"])
            decision = interrupt(proposal)
            if decision.get("decision") != "confirm":
                log("action_declined", action=e["name"])
                return {"declined": True, "note": "The customer declined. Nothing was changed."}
            ok, status, data = http(e, params, actor=config.ACTION_ACTOR)
            log("action_executed", action=e["name"], ok=ok, status=status)
            return data if ok else {"error": data, "http_status": status}

        schema = {k: v for k, v in e["input_schema"].items()}
        if e["kind"] == "action":
            schema = {**schema, "properties": {**schema["properties"], "summary": {
                "type": "string", "description": "One customer-facing line describing the change, shown on the confirm card."}}}
        desc = e["description"] or e["name"]
        if e["kind"] == "action":
            desc += " WRITE ACTION: the customer sees a confirmation card and must click Confirm before anything changes."
        return StructuredTool(name=e["name"], description=desc, args_schema=schema, func=run)

    for e in MANIFEST:
        tools[e["name"]] = make(e)
    return tools
