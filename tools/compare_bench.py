"""Compare benchmark summaries written by `npm run eval` (improve/benchmarks/*.json).

    python tools/compare_bench.py                       # latest ICM vs latest RAG
    python tools/compare_bench.py a.json b.json [...]   # any set of runs, side by side
"""
import json
import sys
from pathlib import Path

BENCH = Path(__file__).resolve().parents[1] / "improve" / "benchmarks"


def latest(system: str) -> Path | None:
    files = sorted(BENCH.glob(f"*-{system}-*.json"))
    return files[-1] if files else None


def main(argv: list[str]) -> int:
    paths = [Path(a) for a in argv] or [p for p in (latest("icm"), latest("rag")) if p]
    if not paths:
        print("No benchmark files yet. Run: cd agent && npm run eval -- --system icm   (and --system rag)")
        return 1
    runs = [json.loads(p.read_text()) for p in paths]
    rows = [
        ("System", lambda r: r["system"].upper()), ("Model", lambda r: r["model"]), ("Date", lambda r: r["date"][:16]),
        ("Cases × runs", lambda r: f'{r["cases"]} × {r["runs"]}'),
        ("Pass rate (all runs)", lambda r: f'{r["pass_rate"] * 100:.0f}%'),
        ("Cases passing every run", lambda r: f'{r["cases_all_runs_pass"]}/{r["cases"]}'),
        ("Latency p50 / p95 per turn", lambda r: f'{r["latency_ms_per_turn"]["p50"]} / {r["latency_ms_per_turn"]["p95"]} ms'),
        ("Model calls per turn", lambda r: r["llm_calls_per_turn"]),
        ("Input tokens per turn", lambda r: r["input_tokens_per_turn"]),
        ("Tool calls per turn", lambda r: r["tool_calls_per_turn"]),
        ("Model load time per turn (ms)", lambda r: r.get("model_load_ms_per_turn", "n/a")),
        ("Calls with a cut-off prompt (must be 0)", lambda r: r.get("truncated_calls", "n/a")),
        ("Guard corrections / router fallbacks per 100 turns", lambda r: r.get("corrections_per_100_turns", "n/a")),
    ]
    out = ["| Metric | " + " | ".join(p.stem for p in paths) + " |", "|---|" + "---|" * len(paths)]
    out += [f"| {name} | " + " | ".join(str(f(r)) for r in runs) + " |" for name, f in rows]
    ids = sorted({c["id"] for r in runs for c in r["per_case"]})
    out += ["", "| Case | " + " | ".join(r["system"].upper() for r in runs) + " |", "|---|" + "---|" * len(runs)]
    for cid in ids:
        cells = []
        for r in runs:
            c = next((x for x in r["per_case"] if x["id"] == cid), None)
            cells.append("—" if not c else f'{"✅" if c["passed"] == c["runs"] else "⚠️" if c["passed"] else "❌"} {c["passed"]}/{c["runs"]}')
        out.append(f"| {cid} | " + " | ".join(cells) + " |")
    print("\n".join(out))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
