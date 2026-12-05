"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LoaderCircle, UserPlus } from "lucide-react";
import { NotioBrand } from "@/components/notio-brand";

export function InviteAcceptance({ signedInEmail }: { signedInEmail: string | null }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const token = window.location.hash.slice(1);
    if (!token) {
      setError("Der Einladungslink enthält kein gültiges Token.");
      return;
    }
    const formData = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/invitations/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          ...(signedInEmail ? {} : { name: formData.get("name"), password: formData.get("password") }),
        }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Einladung konnte nicht angenommen werden.");
      setAccepted(true);
      window.history.replaceState(null, "", window.location.pathname);
      if (signedInEmail) {
        router.replace("/");
        router.refresh();
      }
    } catch (acceptError) {
      setError(acceptError instanceof Error ? acceptError.message : "Einladung konnte nicht angenommen werden.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <section aria-labelledby="invite-title" className="auth-panel">
        <NotioBrand />
        <h1 id="invite-title">Workspace-Einladung</h1>
        {accepted ? (
          <div className="invite-accepted" role="status">
            <p>Einladung angenommen.</p>
            {!signedInEmail && <Link className="workspace-menu-link" href="/login?returnTo=%2Fselect-workspace">Anmelden</Link>}
          </div>
        ) : (
          <form className="auth-form" onSubmit={(event) => void accept(event)}>
            {signedInEmail ? (
              <p className="workspace-menu-note">Angemeldet als {signedInEmail}</p>
            ) : (
              <>
                <label className="auth-field"><span>Name</span><input autoComplete="name" maxLength={80} minLength={1} name="name" required /></label>
                <label className="auth-field"><span>Neues Passwort</span><input autoComplete="new-password" maxLength={128} minLength={10} name="password" required type="password" /></label>
              </>
            )}
            {error && <p className="auth-error" role="alert">{error}</p>}
            <button className="auth-submit" disabled={pending} type="submit">
              {pending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={16} /> : <UserPlus aria-hidden="true" size={16} />}
              Einladung annehmen
            </button>
          </form>
        )}
      </section>
    </main>
  );
}