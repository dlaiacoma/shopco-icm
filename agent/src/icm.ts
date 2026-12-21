// ICM workspace loader: reads the layered files and assembles exactly the context a stage asks for.
import fs from "node:fs";
import path from "node:path";

export const ICM_ROOT = path.resolve(process.env.ICM_ROOT ?? path.join(import.meta.dirname, "..", "..", "icm"));

export interface InputRow { layer: string; file: string; scope: string; why: string }
export type StageMode = "router" | "single-turn" | "multi-turn";
export interface StageContract {
  id: string; title: string; raw: string;
  inputs: InputRow[]; tools: string[]; actions: string[]; next: string[];
  mode: StageMode;              // CR-0004/0005: how the runtime treats replies in this stage
  requiredLookups: string[];    // CR-0005: at least one must succeed in a stage visit before a text-only reply
}
export interface LoadedFile { layer: string; file: string; scope: string; text: string; tokens: number; missing?: boolean }

const read = (rel: string) => fs.readFileSync(path.join(ICM_ROOT, rel), "utf8");
export const approxTokens = (s: string) => Math.ceil(s.length / 4);

function section(md: string, heading: string): string {
  const m = md.match(new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, "m"));
  return m ? m[1] : "";
}
const bulletIds = (s: string) => [...s.matchAll(/^- `?([a-z0-9_-]+)`?/gm)].map((m) => m[1]);

export function stageIds(): string[] {
  return fs.readdirSync(path.join(ICM_ROOT, "stages")).filter((d) =>
    fs.existsSync(path.join(ICM_ROOT, "stages", d, "CONTEXT.md"))).sort();
}

export function loadStage(id: string): StageContract {
  const raw = read(`stages/${id}/CONTEXT.md`);
  const inputs = section(raw, "Inputs").split("\n")
    .filter((l) => /^\|\s*L\d/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()))
    .map(([layer, file, scope, why]) => ({ layer, file, scope, why }));
  return {
    id, raw, inputs,
    title: (raw.match(/^# (.*)$/m)?.[1] ?? id),
    tools: bulletIds(section(raw, "Allowed tools")),
    actions: bulletIds(section(raw, "Allowed actions")),
    next: bulletIds(section(raw, "Next")),
    mode: (section(raw, "Mode").match(/router|single-turn|multi-turn/)?.[0] ?? "multi-turn") as StageMode,
    requiredLookups: bulletIds(section(raw, "Required lookups")),
  };
}

/** Scoped extraction. Scope forms: "all" | "§3, §4.1-4.4" (SOP sections) | "tool_a, tool_b" (### blocks) |
 *  "address" (a top-level key of a JSON file). */
export function extract(text: string, scope: string, file: string): string {
  const s = scope.trim();
  if (!s || s.toLowerCase() === "all") return text;

  if (file.endsWith(".json")) {
    try {
      const obj = JSON.parse(text);
      const keys = s.split(",").map((k) => k.trim());
      return JSON.stringify(Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]])), null, 2);
    } catch { return text; }
  }

  if (s.includes("§")) {
    const lines = text.split("\n");
    const head = (lines.find((l) => /^# /.test(l)) ?? "") + "\n";
    const wanted = s.split(",").map((x) => x.trim().replace(/^§/, ""));
    const parts: string[] = [];
    for (const w of wanted) {
      const range = w.match(/^(\d+)\.(\d+)\s*[-–]\s*(?:\1\.)?(\d+)$/);
      if (range) {
        const [, major, a, b] = range;
        const ids = new Set(Array.from({ length: +b - +a + 1 }, (_, i) => `${major}.${+a + i}`));
        parts.push(sectionHeading(lines, major) + lines.filter((l) => ids.has(l.split(" ")[0])).join("\n"));
      } else if (/^\d+\.\d+$/.test(w)) {
        parts.push(sectionHeading(lines, w.split(".")[0]) + lines.filter((l) => l.startsWith(w + " ")).join("\n"));
      } else if (/^\d+$/.test(w)) {
        const start = lines.findIndex((l) => l.startsWith(`## ${w}. `));
        if (start < 0) continue;
        const end = lines.findIndex((l, i) => i > start && l.startsWith("## "));
        parts.push(lines.slice(start, end < 0 ? undefined : end).join("\n").trim());
      }
    }
    return head + parts.join("\n\n");
  }

  // ### block selection by keyword (API excerpts)
  const keys = s.split(",").map((k) => k.trim().toLowerCase());
  const blocks = text.split(/^(?=### )/m);
  const picked = blocks.filter((b) => b.startsWith("### ") && keys.some((k) => b.split("\n")[0].toLowerCase().includes(k)));
  return picked.length ? picked.join("\n").trim() : text;
}

function sectionHeading(lines: string[], major: string): string {
  const h = lines.find((l) => l.startsWith(`## ${major}. `));
  return h ? h + "\n" : "";
}

export function loadInputs(stage: StageContract, runDir: string): LoadedFile[] {
  return stage.inputs.map((inp) => {
    const rel = inp.file.replace("{run}", path.basename(runDir));
    const abs = path.join(ICM_ROOT, rel);
    if (rel.endsWith("/")) { // a whole run folder: concatenate stage outputs
      if (!fs.existsSync(abs)) return { ...inp, file: rel, text: "(empty)", tokens: 1, missing: true };
      const outs = fs.readdirSync(abs).filter((d) => fs.existsSync(path.join(abs, d, "output.json"))).sort()
        .map((d) => `--- ${d}/output.json\n${fs.readFileSync(path.join(abs, d, "output.json"), "utf8")}`);
      const text = outs.join("\n") || "(no stage outputs yet)";
      return { ...inp, file: rel, text, tokens: approxTokens(text) };
    }
    if (!fs.existsSync(abs)) return { ...inp, file: rel, text: "(not created yet)", tokens: 3, missing: true };
    let text = fs.readFileSync(abs, "utf8");
    text = text.replace(/^---\n[\s\S]*?\n---\n/, (fm) => { // keep only id/version from frontmatter
      const keep = fm.split("\n").filter((l) => /^(doc_id|version|service):/.test(l));
      return keep.length ? `[${keep.join(" | ")}]\n` : "";
    });
    text = extract(text, inp.scope, rel);
    return { ...inp, file: rel, text, tokens: approxTokens(text) };
  });
}

export const layer0 = () => read("CLAUDE.md");
export const layer1 = () => read("CONTEXT.md");
export const readIcmFile = (rel: string) => {
  const abs = path.resolve(ICM_ROOT, rel);
  if (!abs.startsWith(ICM_ROOT)) throw new Error("outside workspace");
  return fs.readFileSync(abs, "utf8");
};
