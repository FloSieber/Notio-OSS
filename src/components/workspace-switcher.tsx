"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, LoaderCircle, PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import type { WorkspaceRole } from "@/server/workspace-context";

type WorkspaceSummary = { id: string; name: string; role: WorkspaceRole };
type WorkspaceSwitcherProps = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onCloseMobile: () => void;
  workspaces?: readonly WorkspaceSummary[];
  activeWorkspaceId?: string;
  workspaceRole?: WorkspaceRole;
};

const roleLabels: Record<WorkspaceRole, string> = { OWNER: "Owner", ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer" };

export function WorkspaceSwitcher({
  sidebarCollapsed,
  onToggleSidebar,
  onCloseMobile,
  workspaces = [],
  activeWorkspaceId = "",
  workspaceRole = "VIEWER",
}: WorkspaceSwitcherProps) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const switcherRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const createInputRef = useRef<HTMLInputElement>(null);
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId);

  useEffect(() => {
    if (!menuOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (!switcherRef.current?.contains(event.target as Node)) setMenuOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setCreateOpen(false);
        triggerRef.current?.focus();
      }
    }

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (createOpen) createInputRef.current?.focus();
  }, [createOpen]);

  async function selectWorkspace(workspaceId: string) {
    if (workspaceId === activeWorkspaceId || pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/workspaces/active", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId }),
      });
      if (!response.ok) {
        setError("Workspace konnte nicht gewechselt werden.");
        return;
      }
      setMenuOpen(false);
      onCloseMobile();
      router.refresh();
    } catch {
      setError("Workspace konnte nicht gewechselt werden.");
    } finally {
      setPending(false);
    }
  }

  async function createWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: formData.get("workspaceName") }),
      });
      if (!response.ok) {
        setError("Workspace konnte nicht erstellt werden.");
        return;
      }
      setMenuOpen(false);
      setCreateOpen(false);
      onCloseMobile();
      router.refresh();
    } catch {
      setError("Workspace konnte nicht erstellt werden.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="workspace-switcher" ref={switcherRef}>
      <button
        aria-expanded={menuOpen}
        aria-controls="workspace-switcher-menu"
        className="workspace-switcher-button"
        onClick={() => setMenuOpen((isOpen) => !isOpen)}
        ref={triggerRef}
        type="button"
      >
        <Image alt="" aria-hidden="true" className="workspace-mark" height={26} src="/notio-symbol.png" unoptimized width={26} />
        <span className="workspace-label">
          <span className="workspace-product-name">notio.</span>
          <span className="workspace-name">{activeWorkspace?.name ?? "Workspace"}</span>
        </span>
        <ChevronDown aria-hidden="true" className="workspace-chevron" size={13} />
      </button>
      <button
        aria-label="Seitenleiste ausblenden"
        className="icon-button sidebar-collapse-button"
        onClick={onToggleSidebar}
        title="Seitenleiste ausblenden"
        type="button"
      >
        {sidebarCollapsed ? <PanelLeftOpen aria-hidden="true" size={16} /> : <PanelLeftClose aria-hidden="true" size={16} />}
      </button>
      <button
        aria-label="Seitenleiste schließen"
        className="icon-button mobile-sidebar-close"
        onClick={onCloseMobile}
        title="Seitenleiste schließen"
        type="button"
      >
        <PanelLeftClose aria-hidden="true" size={16} />
      </button>
      {menuOpen && (
        <div aria-label="Workspace-Auswahl" className="workspace-menu" id="workspace-switcher-menu" role="group">
          <div className="workspace-menu-heading">
            <span>{activeWorkspace?.name ?? "Workspace"}</span>
            <span className="workspace-role-label">{roleLabels[workspaceRole]}</span>
          </div>
          {workspaces.length > 1 && (
            <div aria-label="Arbeitsbereiche" className="workspace-menu-list" role="group">
              {workspaces.map((workspace) => (
                <button
                  aria-pressed={workspace.id === activeWorkspaceId}
                  className="workspace-menu-link workspace-choice"
                  disabled={pending}
                  key={workspace.id}
                  onClick={() => void selectWorkspace(workspace.id)}
                  type="button"
                >
                  <span>{workspace.name}</span>
                  <span className="workspace-role-label">{workspace.id === activeWorkspaceId ? <Check aria-label={roleLabels[workspace.role]} size={14} /> : roleLabels[workspace.role]}</span>
                </button>
              ))}
            </div>
          )}
          {createOpen ? (
            <form className="workspace-create-form" onSubmit={(event) => void createWorkspace(event)}>
              <label className="workspace-create-label">
                Neuer Workspace
                <input autoComplete="off" maxLength={80} minLength={1} name="workspaceName" ref={createInputRef} required />
              </label>
              <button className="workspace-menu-link" disabled={pending} type="submit">
                {pending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={14} /> : <Plus aria-hidden="true" size={14} />}
                Erstellen
              </button>
            </form>
          ) : (
            <button className="workspace-menu-link" disabled={pending} onClick={() => { setError(null); setCreateOpen(true); }} type="button">
              <Plus aria-hidden="true" size={14} />
              Workspace erstellen
            </button>
          )}
          {error && <p className="workspace-menu-error" role="alert">{error}</p>}
          <Link className="workspace-menu-link" href="/settings" onClick={() => { setMenuOpen(false); onCloseMobile(); }}>
            Einstellungen
          </Link>
        </div>
      )}
    </div>
  );
}