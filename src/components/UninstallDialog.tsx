import { useEffect, useRef, useState } from "react";
import { call, type SettingsView } from "../lib/api";
import { errorText } from "../lib/format";
import { ErrorNote, Note } from "./ui";

/** Asks before the app removes itself. */
export function UninstallDialog({ view, onClose }: { view: SettingsView; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [deleteData, setDeleteData] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    // The safe answer, so Enter does not uninstall.
    cancel.current?.focus();
  }, []);

  const uninstall = async () => {
    setBusy(true);
    setError(null);
    try {
      // The app closes when this works.
      await call("uninstall_app", { deleteData });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="dialog small-dialog" aria-labelledby="uninstall-title" onClose={onClose}>
      <div className="dialog-head">
        <h2 id="uninstall-title">Uninstall Deadlock Stats?</h2>
      </div>
      <div className="dialog-body">
        <p style={{ margin: 0 }}>Removes the app and the in-game mod. Your videos stay.</p>
        <label className="check">
          <input type="checkbox" checked={deleteData} disabled={busy} onChange={(e) => setDeleteData(e.target.checked)} />
          <span>Delete settings and video marks too</span>
        </label>
        {view.mpo?.off && <Note plain>MPO stays off in Windows. To turn it back on, first switch off “Fix stutter while the overlay is open”.</Note>}
        {error && <ErrorNote error={error} />}
      </div>
      <div className="dialog-foot row">
        <button ref={cancel} type="button" className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn danger" disabled={busy} onClick={uninstall}>
          {busy ? "Uninstalling …" : "Uninstall"}
        </button>
      </div>
    </dialog>
  );
}
