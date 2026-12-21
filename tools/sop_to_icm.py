"""SOP + API  ->  ICM workspace compiler.

    python tools/sop_to_icm.py ingest   # sops/*.docx      -> icm/sources/<ID>.md   (Layer 3 knowledge)
    python tools/sop_to_icm.py apis     # FastAPI OpenAPI  -> icm/shared/api/*.md + tools.json (Layer 3 + tool manifest)
    python tools/sop_to_icm.py check    # traceability: SOP coverage, version drift, tool/role consistency
    python tools/sop_to_icm.py all

Stage contracts (icm/stages/*/CONTEXT.md) are authored, then kept honest by `check`:
every procedure step in an in-scope SOP must be cited by a stage, or listed as an
intentional exclusion in tools/coverage.json; every cited SOP version must match the
ingested source; every tool a stage allows must exist and be permitted for the role.
"""
import hashlib
import importlib
import json
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
SOPS = ROOT / "sops"
ICM = ROOT / "icm"
SOURCES = ICM / "sources"
API_DIR = ICM / "shared" / "api"
TOOL_MAP = ROOT / "tools" / "tool_map.json"
COVERAGE = ROOT / "tools" / "coverage.json"


# ----------------------------------------------------------------------------- ingest
def _iter_blocks(doc):
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    for child in doc.element.body.iterchildren():
        tag = child.tag.split("}")[1]
        if tag == "p":
            yield Paragraph(child, doc)
        elif tag == "tbl":
            yield Table(child, doc)


def _md_table(t) -> str:
    rows = [[c.text.strip().replace("|", "\\|") for c in r.cells] for r in t.rows]
    out = ["| " + " | ".join(rows[0]) + " |", "|" + "---|" * len(rows[0])]
    out += ["| " + " | ".join(r) + " |" for r in rows[1:]]
    return "\n".join(out)


def docx_to_md(path: Path) -> tuple[dict, str]:
    import docx
    from docx.table import Table
    doc = docx.Document(str(path))
    meta, lines, first_table = {}, [], True
    for b in _iter_blocks(doc):
        if isinstance(b, Table):
            if first_table:  # the document-control table
                first_table = False
                meta = {r.cells[0].text.strip(): r.cells[1].text.strip() for r in b.rows}
                continue
            lines += [_md_table(b), ""]
            continue
        text = b.text.replace("\t", " ").strip()
        if not text:
            continue
        style = (b.style.name or "").lower()
        if style == "title":
            continue  # title comes from frontmatter
        if style.startswith("heading"):
            lines += ["", f"## {text}", ""]
        elif b._p.pPr is not None and b._p.pPr.numPr is not None:
            lines.append(f"- {text}")
        else:
            lines += [text, ""] if not re.match(r"^\d+\.\d+ ", text) else [text]
    body = re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip() + "\n"
    return meta, body


def ingest():
    SOURCES.mkdir(parents=True, exist_ok=True)
    for f in sorted(SOPS.glob("*.docx")):
        meta, body = docx_to_md(f)
        doc_id = meta.get("Document ID") or f.stem.split()[0]
        sha = hashlib.sha256(f.read_bytes()).hexdigest()[:12]
        front = "\n".join([
            "---",
            f"doc_id: {doc_id}",
            f"title: {meta.get('Title', '')}",
            f"version: \"{meta.get('Version', '')}\"",
            f"effective: {meta.get('Effective date', '')}",
            f"owner: {meta.get('Owner', '')}",
            f"source_file: sops/{f.name}",
            f"source_sha256: {sha}",
            f"ingested: {date.today().isoformat()}",
            "generated: true  # do not edit. Change the Word SOP and re-run ingest",
            "---",
        ])
        out = SOURCES / f"{doc_id}.md"
        out.write_text(f"{front}\n\n# {doc_id} {meta.get('Title', '')}\n\n{body}")
        print(f"ingest  {f.name}  ->  {out.relative_to(ROOT)}")


# ----------------------------------------------------------------------------- apis
def _clean(schema):
    if isinstance(schema, dict):
        return {k: _clean(v) for k, v in schema.items() if k not in ("title", "examples")}
    if isinstance(schema, list):
        return [_clean(s) for s in schema]
    return schema


def _resolve(spec, schema):
    if "$ref" in schema:
        name = schema["$ref"].split("/")[-1]
        return spec["components"]["schemas"][name]
    return schema


def build_entry(spec, entry, svc_cfg, kind):
    method, path = entry["op"].split(" ", 1)
    op = spec["paths"][path][method.lower()]
    rename = entry.get("rename", {})
    inject = entry.get("inject", {})
    props, required, path_params, query_params, body_params = {}, [], [], [], []

    for p in op.get("parameters", []):
        name = rename.get(p["name"], inject.get(p["name"], p["name"]))
        (path_params if p["in"] == "path" else query_params).append(name)
        if p["name"] in inject:
            continue
        props[name] = _clean(p.get("schema", {}))
        if p.get("description"):
            props[name]["description"] = p["description"]
        if p.get("required"):
            required.append(name)

    rb = op.get("requestBody", {}).get("content", {}).get("application/json", {}).get("schema")
    if rb:
        body = _resolve(spec, rb)
        for name, s in body.get("properties", {}).items():
            if name == "actor":
                continue  # set by the action executor, never by the model
            body_params.append(name)
            props[name] = _clean(s)
            if name in body.get("required", []):
                required.append(name)

    new_path = path
    for old, new in {**rename, **inject}.items():
        new_path = new_path.replace("{" + old + "}", "{" + new + "}")

    desc = (op.get("description") or op.get("summary") or "").strip()
    return {
        "name": entry["name"], "kind": kind, "service": entry["service"],
        "base_url_env": svc_cfg["base_url_env"], "default_url": svc_cfg["default_url"],
        "method": method, "path": new_path, "source_op": entry["op"],
        "path_params": path_params, "query_params": query_params, "body_params": body_params,
        "inject": list(inject.values()),
        "description": desc + (f" ({entry['note']})" if entry.get("note") else ""),
        "input_schema": {"type": "object", "properties": props, "required": required},
    }


def apis():
    tmap = json.loads(TOOL_MAP.read_text())
    API_DIR.mkdir(parents=True, exist_ok=True)
    specs = {name: importlib.import_module(cfg["module"]).app.openapi() for name, cfg in tmap["services"].items()}
    entries = [build_entry(specs[e["service"]], e, tmap["services"][e["service"]], "tool") for e in tmap["tools"]]
    entries += [build_entry(specs[e["service"]], e, tmap["services"][e["service"]], "action") for e in tmap["actions"]]

    manifest = {"generated_from": "tools/tool_map.json + live OpenAPI", "generated": date.today().isoformat(),
                "versions": {n: s["info"]["version"] for n, s in specs.items()}, "entries": entries}
    (API_DIR / "tools.json").write_text(json.dumps(manifest, indent=2))
    print(f"apis    {len(entries)} tools/actions  ->  icm/shared/api/tools.json")

    # Human/model-readable excerpts, one ### block per exposed operation (loadable by name).
    for svc, spec in specs.items():
        lines = ["---", f"service: {svc}", f"title: {spec['info']['title']}",
                 f"version: \"{spec['info']['version']}\"", "generated: true", "---", "",
                 f"# {spec['info']['title']}", "", spec["info"].get("description", ""), ""]
        for e in [x for x in entries if x["service"] == svc]:
            lines += [f"### {e['name']}: {e['method']} {e['path']}",
                      f"Kind: **{'read tool' if e['kind'] == 'tool' else 'WRITE action (human-confirmed)'}**  ",
                      f"Source op: `{e['source_op']}`", ""]
            if e["description"]:
                lines += [e["description"], ""]
            if e["inject"]:
                lines += [f"Injected by runtime: {', '.join(e['inject'])}", ""]
            props = e["input_schema"]["properties"]
            if props:
                lines.append("| Param | Type | Required |")
                lines.append("|---|---|---|")
                for k, v in props.items():
                    t = v.get("type") or "/".join(a.get("type", "?") for a in v.get("anyOf", []))
                    lines.append(f"| {k} | {t} | {'yes' if k in e['input_schema']['required'] else ''} |")
                lines.append("")
        (API_DIR / f"{svc}.md").write_text("\n".join(lines))
        print(f"apis    {svc}  ->  icm/shared/api/{svc}.md")


# ----------------------------------------------------------------------------- check
def _expand(sec: str) -> list[str]:
    """'5.1-5.7' -> [5.1..5.7]; '4' -> ['4']; '4.2' -> ['4.2']"""
    sec = sec.strip().lstrip("§")
    m = re.fullmatch(r"(\d+)\.(\d+)\s*[-–]\s*(?:\1\.)?(\d+)", sec)
    if m:
        return [f"{m.group(1)}.{i}" for i in range(int(m.group(2)), int(m.group(3)) + 1)]
    return [sec]


def _source_meta(path: Path) -> dict:
    text = path.read_text()
    fm = re.search(r"^---\n(.*?)\n---", text, re.S).group(1)
    meta = {}
    for line in fm.splitlines():
        k, _, v = line.partition(":")
        meta[k.strip()] = v.split("#")[0].strip().strip('"')
    return meta


def _procedure_steps(path: Path) -> list[str]:
    steps, in_proc = [], False
    for line in path.read_text().splitlines():
        if line.startswith("## "):
            in_proc = "procedure" in line.lower()
        elif in_proc and re.match(r"^\d+\.\d+ ", line):
            steps.append(line.split(" ", 1)[0])
    return steps


def check() -> int:
    problems, report = [], ["# ICM traceability report", f"Generated {date.today().isoformat()}", ""]
    sources = {p.stem: _source_meta(p) for p in SOURCES.glob("*.md")}
    manifest = json.loads((API_DIR / "tools.json").read_text())
    known = {e["name"]: e for e in manifest["entries"]}
    role = json.loads((ICM / "_config" / "roles" / "digital-assistant.json").read_text())
    cov = json.loads(COVERAGE.read_text())

    cited: dict[str, set] = {}
    report += ["## Stages", "", "| Stage | Cites | Tools | Actions |", "|---|---|---|---|"]
    for ctx in sorted((ICM / "stages").glob("*/CONTEXT.md")):
        stage = ctx.parent.name
        text = ctx.read_text()
        trace = re.search(r"## Traceability\n(.*?)(\n## |\Z)", text, re.S)
        cites = []
        if not trace:
            problems.append(f"{stage}: missing '## Traceability' section")
        else:
            for m in re.finditer(r"^\|\s*((?:SOP|GUIDE)-\d+)\s*\|\s*([\d.]+)\s*\|\s*([^|]+)\|", trace.group(1), re.M):
                doc, ver, secs = m.group(1), m.group(2), m.group(3)
                cites.append(doc)
                if doc not in sources:
                    problems.append(f"{stage}: cites {doc}, which is not ingested")
                elif sources[doc]["version"] != ver:
                    problems.append(f"{stage}: DRIFT. Cites {doc} v{ver}, but the source is v{sources[doc]['version']}")
                for s in secs.split(","):
                    for x in _expand(s):
                        cited.setdefault(doc, set()).add(x)
        # Every SOP a stage LOADS must also be CITED, or a version bump won't flag the stage for review.
        inputs = re.search(r"## Inputs\n(.*?)(\n## |\Z)", text, re.S)
        loaded = set(re.findall(r"sources/((?:SOP|GUIDE)-\d+)\.md", inputs.group(1) if inputs else ""))
        for doc in sorted(loaded - set(cites)):
            problems.append(f"{stage}: loads {doc} but doesn't cite it in Traceability, so version drift can't be detected")
        tools = re.findall(r"^- `?([a-z_]+)`?", (re.search(r"## Allowed tools\n(.*?)(\n## |\Z)", text, re.S)
                                                  or [None, ""])[1], re.M)
        acts = re.findall(r"^- `?([a-z_]+)`?", (re.search(r"## Allowed actions\n(.*?)(\n## |\Z)", text, re.S)
                                                 or [None, ""])[1], re.M)
        mode = re.search(r"## Mode\n(router|single-turn|multi-turn)", text)
        if not mode:
            problems.append(f"{stage}: missing '## Mode' (router | single-turn | multi-turn)")
        required = re.findall(r"^- `?([a-z_]+)`?", (re.search(r"## Required lookups\n(.*?)(\n## |\Z)", text, re.S)
                                                     or [None, ""])[1], re.M)
        for t in required:
            if t not in tools:
                problems.append(f"{stage}: required lookup '{t}' is not in Allowed tools, so the stage could never satisfy it")
        if mode and mode.group(1) == "router" and tools:
            problems.append(f"{stage}: router stages must have no data tools (CR-0002)")
        for t in tools:
            if t not in known or known[t]["kind"] != "tool":
                problems.append(f"{stage}: allows unknown read tool '{t}'")
            elif t not in role["tools"]:
                problems.append(f"{stage}: allows '{t}' but role {role['role']} does not permit it")
        for a in acts:
            if a not in known or known[a]["kind"] != "action":
                problems.append(f"{stage}: allows unknown action '{a}'")
            elif a not in role["actions"]:
                problems.append(f"{stage}: allows action '{a}' but role {role['role']} does not permit it")
        report.append(f"| {stage} | {', '.join(sorted(set(cites)))} | {', '.join(tools)} | {', '.join(acts)} |")

    report += ["", "## Procedure coverage", ""]
    for doc in cov["in_scope"]:
        steps = _procedure_steps(SOURCES / f"{doc}.md")
        excl = {k.split(" §")[1]: v for k, v in cov["exclusions"].items() if k.startswith(doc + " ")}
        covered = cited.get(doc, set())
        rows = []
        for s in steps:
            parent = s.split(".")[0]
            if s in covered or parent in covered:
                rows.append(f"- [x] {doc} §{s}")
            elif s in excl:
                rows.append(f"- [~] {doc} §{s}: excluded ({excl[s]})")
            else:
                rows.append(f"- [ ] {doc} §{s}: **NOT COVERED**")
                problems.append(f"{doc} §{s} not covered by any stage and not excluded")
        report += [f"### {doc} v{sources[doc]['version']}", *rows, ""]

    # Rules no stage loads (warning): a new SOP rule only reaches the model if some stage's Inputs scope includes it.
    loaded: dict[str, set] = {}
    for ctx in sorted((ICM / "stages").glob("*/CONTEXT.md")):
        inputs = re.search(r"## Inputs\n(.*?)(\n## |\Z)", ctx.read_text(), re.S)
        for m in re.finditer(r"sources/((?:SOP|GUIDE)-\d+)\.md\s*\|\s*([^|]+)\|", inputs.group(1) if inputs else ""):
            doc, scope = m.group(1), m.group(2).strip()
            items = loaded.setdefault(doc, set())
            for part in (["all"] if scope.lower() == "all" else scope.split(",")):
                items.update(_expand(part) if part != "all" else ["*"])
    warnings = []
    for doc in cov["in_scope"] + [d for d in sources if d.startswith("GUIDE")]:
        if doc not in loaded:
            continue
        got = loaded[doc]
        for line in (SOURCES / f"{doc}.md").read_text().splitlines():
            m = re.match(r"^(\d+)\.(\d+) ", line)
            if m and "*" not in got and m.group(0).strip() not in got and m.group(1) not in got:
                key = f"{doc} §{m.group(1)}.{m.group(2)}"
                if key not in cov["exclusions"]:
                    warnings.append(key)
    report += ["## Rules no stage loads (warnings)", ""] + ([f"- {w}" for w in warnings] or ["None."]) + [""]
    print(f"        {len(warnings)} rule(s) not loaded by any stage" + (f": {', '.join(warnings)}" if warnings else ""))

    report += ["## Problems", ""] + ([f"- {p}" for p in problems] or ["None. Every procedure step is traced."])
    out = ICM / "_build" / "trace-report.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text("\n".join(report) + "\n")
    print(f"check   {len(problems)} problem(s)  ->  {out.relative_to(ROOT)}")
    for p in problems:
        print("  !", p)
    return 1 if problems else 0


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    if cmd in ("ingest", "all"):
        ingest()
    if cmd in ("apis", "all"):
        apis()
    if cmd in ("check", "all"):
        sys.exit(check())
