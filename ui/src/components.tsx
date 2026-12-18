import { useState } from "react";
import { AddressInput, ApiError, Validation, api } from "./api";

export function Status({ s }: { s: string }) {
  return <span className={`badge st-${s}`}>{s.replace(/_/g, " ")}</span>;
}

export function ErrorBox({ err }: { err: unknown }) {
  if (!err) return null;
  const msg = err instanceof ApiError ? `${err.status}: ${err.message}` : String(err);
  return <div className="error">{msg}</div>;
}

export function useAsync() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setErr(null);
    try { return await fn(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return { busy, err, run, setErr };
}

const EMPTY: AddressInput = { line1: "", line2: "", city: "", state: "", zip: "" };

/** Address entry with a mandatory Validate step. onAccept gets the standardized, VALID address. */
export function AddressForm({ initial, submitLabel, onAccept, extra }: {
  initial?: AddressInput; submitLabel: string;
  onAccept: (a: AddressInput) => Promise<void> | void; extra?: React.ReactNode;
}) {
  const [a, setA] = useState<AddressInput>(initial ?? EMPTY);
  const [v, setV] = useState<Validation | null>(null);
  const { busy, err, run } = useAsync();
  const set = (k: keyof AddressInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setA({ ...a, [k]: e.target.value }); setV(null);
  };
  const validate = () => run(async () => setV(await api.validate(a)));
  const useCandidate = (c: AddressInput) => { setA(c); setV(null); };

  return (
    <div className="addr-form">
      <div className="grid">
        <label>Street<input value={a.line1} onChange={set("line1")} placeholder="14 Lakeview Dr" /></label>
        <label>Apt / Suite<input value={a.line2 ?? ""} onChange={set("line2")} /></label>
        <label>City<input value={a.city} onChange={set("city")} /></label>
        <label className="narrow">State<input value={a.state} onChange={set("state")} maxLength={2} /></label>
        <label className="narrow">ZIP<input value={a.zip} onChange={set("zip")} maxLength={10} /></label>
      </div>
      {extra}
      <div className="row">
        <button onClick={validate} disabled={busy || !a.line1}>Validate address</button>
        <button className="primary" disabled={busy || v?.status !== "VALID"}
          onClick={() => v?.standardized && run(async () => { await onAccept(v.standardized!); })}>
          {submitLabel}
        </button>
      </div>
      {v && (
        <div className={`validation v-${v.status}`}>
          <b>{v.status}</b>{v.po_box && <span className="badge">PO BOX</span>}
          {v.messages.map((m) => <div key={m}>{m}</div>)}
          {v.status === "VALID" && v.standardized && <div>Standardized: <code>{
            [v.standardized.line1, v.standardized.line2, v.standardized.city, v.standardized.state, v.standardized.zip]
              .filter(Boolean).join(", ")}</code></div>}
          {v.candidates.map((c) => (
            <div key={JSON.stringify(c)}>Suggested: <code>{[c.line1, c.line2, c.city, c.state, c.zip].filter(Boolean).join(", ")}</code>{" "}
              <button onClick={() => useCandidate(c)}>Customer confirmed. Use this</button></div>
          ))}
        </div>
      )}
      <ErrorBox err={err} />
    </div>
  );
}
