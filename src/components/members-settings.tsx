"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Clipboard, LoaderCircle, LogOut, MailPlus, RefreshCw, Shield, Trash2 } from "lucide-react";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import type { WorkspaceRole } from "@/server/workspace-context";

type Member = {
  id: string;
  role: WorkspaceRole;
  user: { id: string; name: string; email: string; emailVerified: boolean; accountStatus: string };
};

type Invitation = { id: string; email: string; role: Exclude<WorkspaceRole, "OWNER">; expiresAt: string; createdAt: string };
type MemberData = { members: Member[]; invitations: Invitation[] };

const roleLabels: Record<WorkspaceRole, string> = { OWNER: "Owner", ADMIN: "Admin", EDITOR: "Editor", VIEWER: "Viewer" };

export function MembersSettings({ role, currentUserId }: { role: WorkspaceRole; currentUserId: string }) {
  const router = useRouter();
  const canManage = role === "OWNER" || role === "ADMIN";
  const [data, setData] = useState<MemberData>({ members: [], invitations: [] });
  const [loading, setLoading] = useState(canManage);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ kind: "remove" | "transfer"; member: Member } | { kind: "leave" } | null>(null);

  async function loadMembers() {
    if (!canManage) return;
    setLoading(true);
    try {
      const response = await fetch("/api/workspaces/members", { cache: "no-store" });
      const result = await response.json() as MemberData & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Mitglieder konnten nicht geladen werden.");
      setData(result);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Mitglieder konnten nicht geladen werden.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void loadMembers(); }, []);

  async function sendRequest(url: string, method: string, body?: unknown) {
    setPendingId(url);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(url, {
        method,
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; inviteUrl?: string };
      if (!response.ok) throw new Error(result.error ?? "Änderung konnte nicht gespeichert werden.");
      if (result.inviteUrl) setInviteUrl(result.inviteUrl);
      await loadMembers();
      router.refresh();
      return result;
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Änderung konnte nicht gespeichert werden.");
      return null;
    } finally {
      setPendingId(null);
    }
  }

  async function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    await sendRequest("/api/workspaces/invitations", "POST", {
      email: formData.get("email"),
      role: formData.get("role"),
    });
  }

  async function updateRole(membershipId: string, nextRole: string) {
    await sendRequest(`/api/workspaces/members/${membershipId}`, "PATCH", { role: nextRole });
  }

  async function removeMember(member: Member) {
    await sendRequest(`/api/workspaces/members/${member.id}`, "DELETE");
  }

  async function transferOwnership(member: Member) {
    await sendRequest("/api/workspaces/members/transfer-owner", "POST", { membershipId: member.id });
  }

  async function copyInvitation() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setNotice("Einladungslink kopiert.");
    } catch {
      setError("Link konnte nicht automatisch kopiert werden. Markiere ihn zum Kopieren.");
    }
  }

  async function leaveWorkspace() {
    await sendRequest("/api/workspaces/members/leave", "POST");
    router.replace("/select-workspace");
  }

  return (
    <article aria-labelledby="members-title" className="document-page settings-page members-page">
      <ConfirmationDialog
        confirmLabel={confirmation?.kind === "transfer" ? "Eigentümerschaft übertragen" : confirmation?.kind === "leave" ? "Workspace verlassen" : "Mitglied entfernen"}
        description={confirmation?.kind === "transfer" ? `Die Eigentümerschaft wird an ${confirmation.member.user.name} übertragen. Du wirst danach Admin.` : confirmation?.kind === "remove" ? `${confirmation.member.user.name} verliert den Zugriff auf diesen Workspace.` : "Dein Zugriff auf diesen Workspace wird sofort entzogen."}
        destructive
        onCancel={() => setConfirmation(null)}
        onConfirm={() => {
          const action = confirmation;
          setConfirmation(null);
          if (action?.kind === "remove") void removeMember(action.member);
          else if (action?.kind === "transfer") void transferOwnership(action.member);
          else if (action?.kind === "leave") void leaveWorkspace();
        }}
        open={confirmation !== null}
        title={confirmation?.kind === "transfer" ? "Eigentümerschaft übertragen?" : confirmation?.kind === "leave" ? "Workspace verlassen?" : "Mitglied entfernen?"}
      />
      <p className="document-preview-label">ARBEITSBEREICH</p>
      <div className="members-heading-row">
        <h1 className="document-title" id="members-title">Mitglieder</h1>
        {canManage && (
          <button className="account-action" disabled={loading} onClick={() => { setInviteOpen(true); setInviteUrl(null); setError(null); }} type="button">
            <MailPlus aria-hidden="true" size={15} />
            Einladen
          </button>
        )}
      </div>
      {!canManage && <p className="members-empty">Du kannst Inhalte dieses Workspaces verwenden, aber keine Mitglieder verwalten.</p>}
      {error && <p className="auth-error" role="alert">{error}</p>}
      {notice && <p className="account-success" role="status">{notice}</p>}
      {canManage && (loading ? <p className="members-empty" role="status">Mitglieder werden geladen …</p> : (
        <>
          <section aria-label="Mitgliederliste" className="members-section">
            {data.members.map((member) => (
              <div className="member-row" key={member.id}>
                <div className="member-identity">
                  <strong>{member.user.name}</strong>
                  <span>{member.user.email}</span>
                </div>
                <span className="member-status">{member.role === "OWNER" ? "Eigentümer" : member.user.accountStatus === "ACTIVE" ? "Aktiv" : "Deaktiviert"}</span>
                {member.role === "OWNER" ? <span className="member-role-static"><Shield aria-hidden="true" size={14} /> Owner</span> : (
                  <label className="member-role-control">
                    <span className="visually-hidden">Rolle für {member.user.name}</span>
                    <select
                      disabled={pendingId === `/api/workspaces/members/${member.id}` || role === "ADMIN" && member.role === "ADMIN"}
                      onChange={(event) => void updateRole(member.id, event.currentTarget.value)}
                      value={member.role}
                    >
                      <option value="ADMIN">Admin</option>
                      <option value="EDITOR">Editor</option>
                      <option value="VIEWER">Viewer</option>
                    </select>
                  </label>
                )}
                {member.role !== "OWNER" && (
                  <div className="member-actions">
                    {role === "OWNER" && member.user.id !== currentUserId && (
                      <button aria-label={`Eigentümerschaft an ${member.user.name} übertragen`} className="icon-button" onClick={() => setConfirmation({ kind: "transfer", member })} title="Eigentümerschaft übertragen" type="button">
                        <Shield aria-hidden="true" size={15} />
                      </button>
                    )}
                    <button aria-label={`${member.user.name} entfernen`} className="icon-button" disabled={role === "ADMIN" && member.role === "ADMIN"} onClick={() => setConfirmation({ kind: "remove", member })} title="Mitglied entfernen" type="button">
                      <Trash2 aria-hidden="true" size={15} />
                    </button>
                  </div>
                )}
              </div>
            ))}
            {data.members.length === 0 && <p className="members-empty">Noch keine Mitglieder.</p>}
          </section>
          <section aria-labelledby="invitations-title" className="members-section">
            <h2 className="settings-section-title" id="invitations-title">Ausstehende Einladungen</h2>
            {data.invitations.map((invitation) => (
              <div className="member-row invitation-row" key={invitation.id}>
                <div className="member-identity">
                  <strong>{invitation.email}</strong>
                  <span>Gültig bis {new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(invitation.expiresAt))}</span>
                </div>
                <span className="member-role-static">{roleLabels[invitation.role]}</span>
                <div className="member-actions">
                  <button aria-label={`Einladung an ${invitation.email} erneut ausstellen`} className="icon-button" disabled={pendingId === `/api/workspaces/invitations/${invitation.id}`} onClick={() => void sendRequest(`/api/workspaces/invitations/${invitation.id}`, "POST")} title="Erneut ausstellen" type="button"><RefreshCw aria-hidden="true" size={15} /></button>
                  <button aria-label={`Einladung an ${invitation.email} widerrufen`} className="icon-button" disabled={pendingId === `/api/workspaces/invitations/${invitation.id}`} onClick={() => void sendRequest(`/api/workspaces/invitations/${invitation.id}`, "DELETE")} title="Widerrufen" type="button"><Trash2 aria-hidden="true" size={15} /></button>
                </div>
              </div>
            ))}
            {data.invitations.length === 0 && <p className="members-empty">Keine ausstehenden Einladungen.</p>}
          </section>
          <section aria-label="Workspace verlassen" className="members-leave-section">
            <button className="account-action" disabled={role === "OWNER"} onClick={() => setConfirmation({ kind: "leave" })} title={role === "OWNER" ? "Übertrage zuerst die Eigentümerschaft" : undefined} type="button">
              <LogOut aria-hidden="true" size={15} />
              Workspace verlassen
            </button>
          </section>
        </>
      ))}
      {inviteOpen && (
        <div className="share-backdrop" onClick={() => setInviteOpen(false)}>
          <section aria-labelledby="invite-title" aria-modal="true" className="share-panel" onClick={(event) => event.stopPropagation()} role="dialog">
            <div className="members-heading-row">
              <h2 className="settings-section-title" id="invite-title">Mitglied einladen</h2>
              <button aria-label="Einladung schließen" className="icon-button" onClick={() => setInviteOpen(false)} type="button">×</button>
            </div>
            {inviteUrl ? (
              <div className="invite-link-result">
                <p>Übergib diesen Einladungslink sicher. Er ist einmalig und 48 Stunden gültig.</p>
                <input aria-label="Einladungslink" readOnly value={inviteUrl} />
                <button className="account-action" onClick={() => void copyInvitation()} type="button"><Clipboard aria-hidden="true" size={15} />Link kopieren</button>
              </div>
            ) : (
              <form className="account-form" onSubmit={(event) => void inviteMember(event)}>
                <label className="auth-field"><span>E-Mail-Adresse</span><input autoComplete="email" maxLength={320} name="email" required type="email" /></label>
                <label className="auth-field"><span>Rolle</span><select defaultValue="EDITOR" name="role"><option value="ADMIN">Admin</option><option value="EDITOR">Editor</option><option value="VIEWER">Viewer</option></select></label>
                <button className="account-action" disabled={pendingId === "/api/workspaces/invitations"} type="submit">
                  {pendingId === "/api/workspaces/invitations" ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} /> : <MailPlus aria-hidden="true" size={15} />}
                  Einladung erstellen
                </button>
              </form>
            )}
          </section>
        </div>
      )}
    </article>
  );
}