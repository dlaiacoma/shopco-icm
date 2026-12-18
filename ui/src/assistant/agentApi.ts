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

async function req<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/agent${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Agent error ${res.status}`);
  return data as T;
}

export const agent = {
  health: () => req<{ ok: boolean; model: string; stages: string[]; has_key: boolean }>("/health"),
  start: (customer_id: string) => req<{ session_id: string; stage: string; run: string }>("/sessions", { customer_id }),
  send: (sid: string, text: string) => req<TurnResult>(`/sessions/${sid}/messages`, { text }),
  decide: (sid: string, aid: string, d: "confirm" | "decline") => req<TurnResult>(`/sessions/${sid}/actions/${aid}/${d}`, {}),
  feedback: (sid: string, rating: "up" | "down", reply: string, comment?: string) =>
    req<unknown>(`/sessions/${sid}/feedback`, { rating, reply, comment }),
  file: async (path: string) => {
    const r = await fetch(`/agent/icm/file?path=${encodeURIComponent(path)}`);
    return r.ok ? r.text() : `(could not read ${path})`;
  },
};
