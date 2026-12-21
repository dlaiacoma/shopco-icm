export interface Proposal {
  id: string; action: string; params: Record<string, unknown>; summary: string; stage: string;
  status: "pending" | "confirmed" | "declined" | "failed"; result?: unknown;
}
export interface CtxFile { layer: string; file: string; scope: string; tokens: number; missing?: boolean }
export interface TraceEvent { t: string; type: string; [k: string]: unknown }
export interface TurnResult {
  replies: string[]; stage: string; pending: Proposal | null; trace: TraceEvent[];
  context: CtxFile[]; completed: { stage: string; at: string }[]; files: string[];
  proposal?: Proposal;
}

export type System = "icm" | "rag";
const BASE: Record<System, string> = { icm: "/agent", rag: "/rag" };

async function req<T>(base: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base}${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? data.detail ?? `Agent error ${res.status}`);
  return data as T;
}

/** One client per system. Both agents expose the same session API (ICM on :8787, LangGraph RAG on :8788). */
export function agentFor(system: System) {
  const b = BASE[system];
  return {
    health: () => req<{ ok: boolean; model: string; stages: string[]; has_key: boolean }>(b, "/health"),
    start: (customer_id: string) => req<{ session_id: string; stage: string; run: string }>(b, "/sessions", { customer_id }),
    send: (sid: string, text: string) => req<TurnResult>(b, `/sessions/${sid}/messages`, { text }),
    decide: (sid: string, aid: string, d: "confirm" | "decline") => req<TurnResult>(b, `/sessions/${sid}/actions/${aid}/${d}`, {}),
    feedback: (sid: string, rating: "up" | "down", reply: string, comment?: string) =>
      req<unknown>(b, `/sessions/${sid}/feedback`, { rating, reply, comment }),
    file: async (path: string) => {
      const r = await fetch(system === "icm" ? `/agent/icm/file?path=${encodeURIComponent(path)}`
                                             : `/rag/file?path=${encodeURIComponent(path)}`);
      return r.ok ? r.text() : `(could not read ${path})`;
    },
  };
}
