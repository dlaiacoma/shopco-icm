import { useEffect, useState } from "react";
import { Address, api, fmtAddr, when } from "../api";
import { AddressForm, ErrorBox, useAsync } from "../components";

export default function AddressesPage({ cid }: { cid: string }) {
  const [list, setList] = useState<Address[]>([]);
  const [editing, setEditing] = useState<Address | "new" | null>(null);
  const [label, setLabel] = useState("Home");
  const [makeDefault, setMakeDefault] = useState(false);
  const { err, run } = useAsync();

  const load = () => run(async () => setList(await api.addresses(cid)));
  useEffect(() => { setEditing(null); load(); }, [cid]); // eslint-disable-line react-hooks/exhaustive-deps

  const startEdit = (a: Address | "new") => {
    setEditing(a);
    setLabel(a === "new" ? "Home" : a.label);
    setMakeDefault(a !== "new" && !!a.is_default);
  };

  return (
    <section>
      <h2>Saved Addresses <small>Address Service · SOP-100</small></h2>
      <table>
        <thead><tr><th>Label</th><th>Address</th><th>Default</th><th>Updated</th><th /></tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.id}>
              <td>{a.label}</td><td>{fmtAddr(a)}</td><td>{a.is_default ? "★ Default" : ""}</td>
              <td>{when(a.updated_at)}</td>
              <td className="actions">
                <button onClick={() => startEdit(a)}>Edit</button>
                {!a.is_default && <button onClick={() => run(async () => { await api.setDefault(cid, a.id); await load(); })}>Make default</button>}
                {!a.is_default && <button className="danger" onClick={() => confirm(`Delete ${a.label}?`) &&
                  run(async () => { await api.deleteAddress(cid, a.id); await load(); })}>Delete</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorBox err={err} />
      {!editing && <button onClick={() => startEdit("new")}>+ Add address</button>}
      {editing && (
        <div className="panel">
          <h3>{editing === "new" ? "Add address" : `Edit "${editing.label}"`}</h3>
          <AddressForm
            key={editing === "new" ? "new" : editing.id}
            initial={editing === "new" ? undefined : editing}
            submitLabel="Save address"
            extra={<div className="row">
              <label>Label <input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
              <label className="check"><input type="checkbox" checked={makeDefault}
                onChange={(e) => setMakeDefault(e.target.checked)} /> Default address</label>
            </div>}
            onAccept={async (std) => {
              const body = { ...std, label, make_default: makeDefault };
              if (editing === "new") await api.addAddress(cid, body);
              else await api.updateAddress(cid, editing.id, body);
              setEditing(null); await load();
            }} />
          <button onClick={() => setEditing(null)}>Cancel</button>
        </div>
      )}
    </section>
  );
}
