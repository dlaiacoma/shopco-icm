"""Detect step of the improvement loop: scan conversation runs for signs the assistant didn't land.

    python tools/triage.py                      # scan icm/runs/*  -> improve/triage-report.md
    python tools/triage.py path/to/run [...]    # scan specific run folders

Detectors (deterministic, cheap, run on every conversation):
  negative_feedback     customer clicked 👎 on a reply
  omitted_open_orders   a tool returned open orders that the reply in the same turn never mentioned
  tool_error            a read tool returned an error
  tool_denied           the model tried a tool outside its stage contract
  proposal_rejected     the model proposed an action with bad params / wrong account
  answered_in_intake    intake (a router) answered an order question itself instead of routing
  answered_without_lookup  a stage with Required lookups replied without any successful lookup that turn
  prompt_truncated      the model server silently dropped part of the prompt (context window too small)
  route_fallback        RAG: the supervisor's routing output was unusable, so the message went to a default agent
  guard_corrected       a runtime guard (CR-0004/0005) caught and corrected the model: router_violation,
                        ask_rejected, grounding_violation, and from CR-0009 premature_finish, loop_stopped, no_reply. A rising rate means the model relies on the guards
Each finding gets a suggested root-cause bucket (see SELF-IMPROVEMENT.md) to speed up diagnosis.
"""
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNS = ROOT / "icm" / "runs"
OUT = ROOT / "improve" / "triage-report.md"
CLOSED = {"DELIVERED", "CANCELLED"}
ORDER_RE = re.compile(r"\bSO-\d{6}\b")
# Same rule the runtime uses to reject ask_customer (agent/src/runtime.ts): these messages must be routed.
ROUTABLE_RE = re.compile(r"\bSO-\d{6}\b|\b(order|orders|where|track|tracking|status|cancel|deliver|delivery|arriv|ship|"
                         r"shipped|package|address|moved|quantity|change)\b", re.I)
LIST_Q_RE = re.compile(r"\borders\b|active|open|pending|current|haven'?t (arrived|come)|on (the|their) way", re.I)
STATUS_RE = re.compile(r"placed|processing|packed|shipped|out for delivery|delivered|cancel", re.I)


def required_lookups() -> dict[str, set[str]]:
    """Stage -> required lookup tools, read from the stage contracts (## Required lookups)."""
    out = {}
    for ctx in (ROOT / "icm" / "stages").glob("*/CONTEXT.md"):
        m = re.search(r"## Required lookups\n(.*?)(\n## |\Z)", ctx.read_text(encoding="utf-8"), re.S)
        if m:
            out[ctx.parent.name] = set(re.findall(r"^- `?([a-z_]+)`?", m.group(1), re.M))
    return out


REQUIRED = required_lookups()


def load_jsonl(p: Path) -> list[dict]:
    if not p.exists():
        return []
    return [json.loads(line) for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


def turns(trace: list[dict]) -> list[list[dict]]:
    """Split the trace into turns, each starting at a customer message."""
    out: list[list[dict]] = []
    for ev in trace:
        if ev["type"] in ("user", "event") or not out:
            out.append([])
        out[-1].append(ev)
    return out


def scan_run(run: Path) -> list[dict]:
    trace = load_jsonl(run / "trace.jsonl")
    findings = []
    for fb in load_jsonl(run / "feedback.jsonl"):
        if fb.get("rating") == "down":
            findings.append({"detector": "negative_feedback", "stage": fb.get("stage"),
                             "detail": f'👎 on: "{fb.get("reply", "")[:140]}"' +
                                       (f' (comment: "{fb["comment"]}")' if fb.get("comment") else ""),
                             "bucket": "needs diagnosis"})
    for t in turns(trace):
        user = next((e.get("text", "") for e in t if e["type"] in ("user", "event")), "")
        replies = " ".join(e.get("text", "") for e in t if e["type"] == "reply")
        mentioned = set(ORDER_RE.findall(replies))
        intake_replies = [e.get("text", "") for e in t if e["type"] == "reply" and e.get("stage") == "00-intake"]
        intake_tools = [e["name"] for e in t if e["type"] == "tool" and e.get("stage") == "00-intake"]
        routed = any(e["type"] == "complete_stage" for e in t)
        ok_tools = {e["name"] for e in t if e["type"] == "tool" and e.get("ok")}
        for e in t:
            st = e.get("stage", "")
            if e["type"] == "reply" and st in REQUIRED and not (REQUIRED[st] & ok_tools) and e.get("via") != "ask_customer":
                findings.append({"detector": "answered_without_lookup", "stage": st,
                                 "detail": f'Customer: "{user[:70]}". Replied with no {"/".join(sorted(REQUIRED[st]))} call this turn: '
                                           f'"{e.get("text", "")[:90]}"', "bucket": "model limitation / grounding"})
                break
        if not routed and intake_replies and (intake_tools or ROUTABLE_RE.search(user) or
                                              ORDER_RE.search(" ".join(intake_replies)) and STATUS_RE.search(" ".join(intake_replies))):
            findings.append({"detector": "answered_in_intake", "stage": "00-intake",
                             "detail": f'Customer: "{user[:80]}". Intake replied without routing'
                                       + (f' after calling {intake_tools}' if intake_tools else "")
                                       + f': "{intake_replies[-1][:100]}"',
                             "bucket": "contract gap (stage overreach)"})
        for e in t:
            if e["type"] == "tool" and not e.get("ok", True):
                findings.append({"detector": "tool_error", "stage": e.get("stage"),
                                 "detail": f'{e["name"]}({json.dumps(e.get("input"))}) → {e.get("preview", "")[:160]}',
                                 "bucket": "tool gap or routing"})
            if e["type"] == "tool_denied":
                findings.append({"detector": "tool_denied", "stage": e.get("stage"),
                                 "detail": f'{e.get("name")} not allowed in this stage', "bucket": "contract gap or routing"})
            if e["type"] == "llm" and (e.get("usage") or {}).get("truncated"):
                findings.append({"detector": "prompt_truncated", "stage": e.get("stage"),
                                 "detail": f'The prompt did not fit the context window ({e["usage"].get("input_tokens")} tokens read) '
                                           f'(customer: "{user[:60]}"). Raise LOCAL_NUM_CTX for both agents',
                                 "bucket": "infrastructure"})
            if e["type"] == "route_fallback":
                findings.append({"detector": "route_fallback", "stage": "supervisor",
                                 "detail": f'RAG supervisor output unusable (router_mode={e.get("router_mode", "tools")}), '
                                           f'customer: "{user[:60]}", raw: "{str(e.get("text", ""))[:80]}". Sent to order_status_agent',
                                 "bucket": "model limitation (router)"})
            if e["type"] in ("router_violation", "ask_rejected", "grounding_violation", "premature_finish", "loop_stopped", "no_reply"):
                findings.append({"detector": "guard_corrected", "stage": e.get("stage"),
                                 "detail": f'{e["type"]} (customer: "{user[:60]}"): model tried "{str(e.get("text", ""))[:90]}"',
                                 "bucket": "model limitation (corrected at runtime)"})
            if e["type"] == "proposal_rejected":
                findings.append({"detector": "proposal_rejected", "stage": e.get("stage"),
                                 "detail": str(e.get("problem")), "bucket": "contract gap"})
            if e["type"] == "tool" and e.get("name") == "list_orders" and e.get("ok") and e.get("result"):
                try:
                    orders = json.loads(e["result"])
                except json.JSONDecodeError:
                    continue
                open_ids = {o["id"] for o in orders if o.get("status") not in CLOSED}
                missing = sorted(open_ids - mentioned)
                # only filters that can hide open orders count; open=true and the injected customer_id are fine
                filt = {k: v for k, v in (e.get("input") or {}).items()
                        if v not in (None, "", False) and k not in ("open", "customer_id")}
                if not LIST_Q_RE.search(user):
                    continue  # a question about one specific order isn't expected to list them all
                if mentioned and missing:
                    findings.append({
                        "detector": "omitted_open_orders", "stage": e.get("stage"),
                        "detail": f'Customer: "{user[:80]}". Reply named {sorted(mentioned)} but left out open '
                                  f'order(s) {missing}. list_orders called with {json.dumps(filt) or "{}"}.',
                        "bucket": "knowledge gap" + (" + tool gap (status filter)" if filt else "")})
                elif filt and mentioned:
                    # The filter itself hid open orders from the model (it never saw them).
                    findings.append({
                        "detector": "omitted_open_orders", "stage": e.get("stage"),
                        "detail": f'Customer: "{user[:80]}". list_orders was filtered with {json.dumps(filt)}, '
                                  f'so other open orders were never retrieved. Reply named {sorted(mentioned)}.',
                        "bucket": "knowledge gap + tool gap (status filter)"})
    for f in findings:
        f["run"] = run.name
    return findings


def main(argv: list[str]) -> int:
    runs = [Path(a) for a in argv] if argv else sorted(p for p in RUNS.glob("*") if p.is_dir())
    findings = [f for r in runs for f in scan_run(r)]
    by_det: dict[str, int] = {}
    for f in findings:
        by_det[f["detector"]] = by_det.get(f["detector"], 0) + 1
    lines = [f"# Triage report ({date.today().isoformat()})", "",
             f"Scanned **{len(runs)}** conversation run(s). **{len(findings)}** finding(s).", ""]
    if by_det:
        lines += ["| Detector | Count |", "|---|---|"] + [f"| {k} | {v} |" for k, v in sorted(by_det.items())] + [""]
        lines += ["| Run | Stage | Detector | Suggested bucket | Detail |", "|---|---|---|---|---|"]
        for f in findings:
            lines.append(f"| `{f['run']}` | {f['stage']} | {f['detector']} | {f['bucket']} | {f['detail'].replace('|', '/')} |")
    lines += ["", "Next: diagnose each cluster from the run's `trace.jsonl` and the stage's loaded context, then write a "
              "change request (see `improve/change-requests/`)."]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"triage  {len(runs)} run(s), {len(findings)} finding(s)  ->  {OUT.relative_to(ROOT)}")
    for f in findings:
        print(f"  ! [{f['detector']}] {f['run']} {f['stage']}: {f['detail'][:150]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
