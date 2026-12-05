"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Search, Share2, X } from "lucide-react";

type Permission = "READ" | "EDIT" | "NONE";
type Grant = { userId: string; permission: "READ" | "EDIT" };
type ShareData = {
  page: { id: string; title: string; database: { id: string } | null };
  members: Array<{ userId: string; role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER"; user: { name: string; email: string } }>;
  grants: Grant[];
  inheritedGrants: Grant[];
  inheritedFrom: { pageId: string; title: string } | null;
};

function ShareDialog({ pageId, onClose }: { pageId: string; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ShareData | null>(null);
  const [permissions, setPermissions] = useState<Record<string, Permission>>({});
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load(signal?: AbortSignal) {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/pages/${pageId}/share`, { cache: "no-store", signal });
      const result = await response.json() as ShareData & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Freigaben konnten nicht geladen werden.");
      setData(result);
      setPermissions(Object.fromEntries(result.grants.map(({ userId, permission }) => [userId, permission])));
    } catch (loadError) {
      if (!signal?.aborted) setError(loadError instanceof Error ? loadError.message : "Freigaben konnten nicht geladen werden.");
    } finally {
      if (!signal?.aborted) setPending(false);
    }
  }

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controller = new AbortController();
    dialog?.showModal();
    void load(controller.signal);
    return () => {
      controller.abort();
      if (dialog?.open) dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, []);

  async function save() {
    if (!data) return;
    setPending(true);
    setError(null);
    setNotice(null);
    const grants = Object.entries(permissions)
      .filter((entry): entry is [string, "READ" | "EDIT"] => entry[1] !== "NONE")
      .map(([userId, permission]) => ({ userId, permission }));
    try {
      const response = await fetch(`/api/pages/${pageId}/share`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ grants, expectedGrants: data.grants }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Freigaben konnten nicht gespeichert werden.");
      setData({ ...data, grants });
      setNotice("Freigaben gespeichert.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Freigaben konnten nicht gespeichert werden.");
    } finally {
      setPending(false);
    }
  }

  const search = query.trim().toLocaleLowerCase();
  const members = data?.members.filter(({ user }) =>
    `${user.name} ${user.email}`.toLocaleLowerCase().includes(search),
  ) ?? [];

  return (
    <dialog aria-labelledby="page-share-title" className="page-share-dialog" onCancel={(event) => { event.preventDefault(); if (!pending) onClose(); }} ref={dialogRef}>
      <div className="page-share-header">
        <div>
          <h2 id="page-share-title">Seite teilen</h2>
          {data && <p>{data.page.title || "Unbenannte Seite"}</p>}
        </div>
        <button aria-label="Freigaben schließen" className="icon-button" disabled={pending} onClick={onClose} type="button"><X aria-hidden="true" size={16} /></button>
      </div>
      <p className="page-share-hint">
        {data?.page.database ? "Datenbankeinträge übernehmen diese Freigaben. Unterseiten nicht." : "Unterseiten übernehmen diese Freigaben nicht."}
      </p>
      {data?.inheritedFrom && <p className="page-share-hint">Ohne direkte Freigabe gilt der Zugriff über „{data.inheritedFrom.title}“. Dieser kann nur an der Datenbank entzogen werden.</p>}
      {data && <label className="page-share-search"><Search aria-hidden="true" size={16} /><input aria-label="Mitglieder suchen" onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Mitglieder suchen" type="search" value={query} /></label>}
      {pending && !data ? <p className="members-empty" role="status">Mitglieder werden geladen …</p> : data && (
        <div className="page-share-list">
          {members.length ? members.map((member) => {
            const manager = member.role === "OWNER" || member.role === "ADMIN";
            const inherited = data.inheritedGrants.find((grant) => grant.userId === member.userId);
            return (
              <div className="page-share-row" key={member.userId}>
                <span aria-hidden="true" className="page-share-avatar">{(member.user.name || member.user.email).slice(0, 1).toLocaleUpperCase()}</span>
                <span className="page-share-person">
                  <strong>{member.user.name}</strong><span>{member.user.email}</span>
                  {manager ? <small>Workspace-Administration · voller Zugriff</small> : member.role === "VIEWER" ? <small>Workspace-Rolle: nur Lesen</small> : inherited ? <small>Datenbankfreigabe: {inherited.permission === "EDIT" ? "Bearbeiten" : "Lesen"} (ohne direkte Freigabe)</small> : null}
                </span>
                {manager ? <span className="page-share-manager">Bearbeiten</span> : (
                  <select
                    aria-label={`Zugriff für ${member.user.name}`}
                    disabled={pending}
                    onChange={(event) => {
                      const permission = event.currentTarget.value as Permission;
                      setPermissions((current) => ({ ...current, [member.userId]: permission }));
                      setNotice(null);
                    }}
                    value={permissions[member.userId] ?? "NONE"}
                  >
                    <option value="NONE">{inherited ? "Keine direkte Freigabe" : "Kein Zugriff"}</option>
                    <option value="READ">Lesen</option>
                    <option disabled={member.role === "VIEWER"} value="EDIT">{member.role === "VIEWER" ? "Bearbeiten (nur Lesen)" : "Bearbeiten"}</option>
                  </select>
                )}
              </div>
            );
          }) : <p className="members-empty">{search ? "Keine Mitglieder gefunden." : "Keine weiteren Workspace-Mitglieder."}</p>}
        </div>
      )}
      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}
      <div className="page-share-footer">
        {error && <button className="page-share-reload" disabled={pending} onClick={() => void load()} type="button">Neu laden</button>}
        <button className="account-action" disabled={pending || !data} onClick={() => void save()} type="button">
          {pending && <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} />}
          {pending && data ? "Speichert …" : "Speichern"}
        </button>
      </div>
    </dialog>
  );
}

export function PageShareControl({ pageId, disabled = false }: { pageId: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button aria-label="Seite teilen" className="page-share-trigger" disabled={disabled} onClick={() => setOpen(true)} type="button">
        <Share2 aria-hidden="true" size={15} /> Teilen
      </button>
      {open && <ShareDialog key={pageId} pageId={pageId} onClose={() => setOpen(false)} />}
    </>
  );
}
