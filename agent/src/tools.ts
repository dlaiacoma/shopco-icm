// Tool manifest (generated from the Python services' OpenAPI by tools/sop_to_icm.py) + a generic HTTP executor.
import fs from "node:fs";
import path from "node:path";
import { ICM_ROOT } from "./icm.js";

export interface ManifestEntry {
  name: string; kind: "tool" | "action"; service: string; base_url_env: string; default_url: string;
  method: string; path: string; source_op: string;
  path_params: string[]; query_params: string[]; body_params: string[]; inject: string[];
  description: string; input_schema: { type: "object"; properties: Record<string, unknown>; required: string[] };
}
export interface Role { role: string; tools: string[]; actions: string[]; action_actor: string; max_steps_per_turn: number }

export const manifest: ManifestEntry[] = JSON.parse(
  fs.readFileSync(path.join(ICM_ROOT, "shared/api/tools.json"), "utf8")).entries;
export const byName = new Map(manifest.map((e) => [e.name, e]));

export function loadRole(name: string): Role {
  return JSON.parse(fs.readFileSync(path.join(ICM_ROOT, "_config/roles", `${name}.json`), "utf8"));
}

export interface Session { customerId: string }

const baseUrl = (e: ManifestEntry) => process.env[e.base_url_env] ?? e.default_url;

export async function http(e: ManifestEntry, input: Record<string, unknown>, s: Session, actor?: string) {
  const params: Record<string, unknown> = { ...input, customer_id: s.customerId };
  let url = baseUrl(e) + e.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(params[k] ?? "")));
  const q = e.query_params.filter((k) => params[k] != null && params[k] !== "")
    .map((k) => `${k}=${encodeURIComponent(String(params[k]))}`);
  if (q.length) url += "?" + q.join("&");
  const body = e.body_params.length || actor
    ? JSON.stringify({ ...Object.fromEntries(e.body_params.filter((k) => k in input).map((k) => [k, input[k]])),
        ...(actor ? { actor } : {}) })
    : undefined;
  let res: Response;
  try {
    res = await fetch(url, { method: e.method, headers: { "content-type": "application/json" }, body });
  } catch {
    throw new Error(`Can't reach the ${e.service} service at ${baseUrl(e)}. Is 'python -m services.run_services' running?`);
  }
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data: res.ok ? data : (data?.detail ?? data) };
}

/** SOP-010 §3.3: only the signed-in customer's orders. Returns an error string or null. */
async function ownership(input: Record<string, unknown>, s: Session): Promise<string | null> {
  const oid = input.order_id;
  if (typeof oid === "string" && oid) {
    const r = await http(byName.get("get_order")!, { order_id: oid }, s);
    if (!r.ok || (r.data as { customer_id?: string })?.customer_id !== s.customerId)
      return `Order ${oid} was not found on this customer's account.`;
  }
  return null;
}

/** Execute a read tool for the model. */
export async function runTool(name: string, input: Record<string, unknown>, s: Session) {
  const e = byName.get(name);
  if (!e || e.kind !== "tool") return { error: `Unknown tool ${name}` };
  const denied = await ownership(input, s);
  if (denied) return { error: denied };
  const r = await http(e, input, s);
  if (r.ok && name === "track_package") {
    const denied2 = await ownership({ order_id: (r.data as { order_id: string }).order_id }, s);
    if (denied2) return { error: "Tracking number not found on this customer's account." };
  }
  return r.ok ? r.data : { error: r.data, http_status: r.status };
}

/** Pre-flight checks before an action proposal is shown to the customer. */
export async function checkProposal(name: string, params: Record<string, unknown>, s: Session): Promise<string | null> {
  const e = byName.get(name);
  if (!e || e.kind !== "action") return `Unknown action ${name}`;
  const missing = e.input_schema.required.filter((k) => params[k] === undefined || params[k] === null || params[k] === "");
  if (missing.length) return `Missing required params: ${missing.join(", ")}`;
  const unknown = Object.keys(params).filter((k) => !(k in e.input_schema.properties));
  if (unknown.length) return `Unknown params: ${unknown.join(", ")}`;
  return ownership(params, s);
}

/** Execute a confirmed action. Only reachable from the human Confirm click, never from the model. */
export async function runAction(name: string, params: Record<string, unknown>, s: Session, actor: string) {
  const e = byName.get(name)!;
  const denied = await ownership(params, s);
  if (denied) return { ok: false, status: 403, data: denied };
  return http(e, params, s, actor);
}
