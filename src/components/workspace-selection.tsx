"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, LoaderCircle, Plus } from "lucide-react";
import { NotioBrand } from "@/components/notio-brand";
import type { WorkspaceRole } from "@/server/workspace-context";

type Workspace = { id: string; name: string; role: WorkspaceRole };
const roleLabels: Record<WorkspaceRole, string> = { OWNER: "Owner", ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer" };

export function WorkspaceSelection({ workspaces }: { workspaces: readonly Workspace[] }) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function selectWorkspace(workspaceId: string) {
    setPendingId(workspaceId);
    setError(null);
    try {
      const response = await fetch("/api/workspaces/active", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (!response.ok) throw new Error("Workspace konnte nicht ausgewählt werden.");
      router.replace("/");
      router.refresh();
    } catch (selectionError) {
      setError(selectionError instanceof Error ? selectionError.message : "Workspace konnte nicht ausgewählt werden.");
    } finally {
      setPendingId(null);
    }
  }

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const name = new FormData(event.currentTarget).get("workspaceName");
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) throw new Error("Workspace konnte nicht erstellt werden.");
      router.replace("/");
      router.refresh();
    } catch (creationError) {
      setError(creationError instanceof Error ? creationError.message : "Workspace konnte nicht erstellt werden.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <main className="workspace-select-page">
      <section aria-labelledby="workspace-select-title" className="workspace-select-panel">
        <NotioBrand />
        <h1 className="document-title" id="workspace-select-title">Workspace auswählen</h1>
        {workspaces.map((workspace) => (
          <button className="workspace-select-row" disabled={pendingId !== null || creating} key={workspace.id} onClick={() => void selectWorkspace(workspace.id)} type="button">
            <span>{workspace.name}</span>
            <span className="workspace-role-label">{pendingId === workspace.id ? <LoaderCircle aria-label="Wird geöffnet" className="auth-spinner" size={15} /> : roleLabels[workspace.role]}</span>
            {pendingId === workspace.id && <Check aria-hidden="true" size={15} />}
          </button>
        ))}
        <form className="workspace-select-create" onSubmit={(event) => void createWorkspace(event)}>
          <label className="auth-field">
            <span>Neuen Workspace erstellen</span>
            <input autoComplete="off" maxLength={80} minLength={1} name="workspaceName" placeholder="Workspace-Name" required />
          </label>
          <button className="account-action" disabled={creating || pendingId !== null} type="submit">
            {creating ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} /> : <Plus aria-hidden="true" size={15} />}
            Erstellen
          </button>
        </form>
        {error && <p className="auth-error" role="alert">{error}</p>}
      </section>
    </main>
  );
}