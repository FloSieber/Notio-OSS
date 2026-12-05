"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, LoaderCircle, LogOut, Save } from "lucide-react";
import { authClient } from "@/lib/auth-client";

type AccountUser = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  accountStatus: string;
};

export function AccountSettings({ user }: { user: AccountUser }) {
  const router = useRouter();
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profilePending, setProfilePending] = useState(false);
  const [passwordPending, setPasswordPending] = useState(false);
  const [signOutPending, setSignOutPending] = useState(false);
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const initials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase();

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextName = name.trim();
    if (!nextName || nextName.length > 80) {
      setProfileError("Der Anzeigename muss zwischen 1 und 80 Zeichen enthalten.");
      setProfileMessage(null);
      return;
    }
    setProfilePending(true);
    setProfileError(null);
    setProfileMessage(null);
    try {
      const result = await authClient.updateUser({ name: nextName });
      if (result.error) {
        setProfileError("Profil konnte nicht gespeichert werden.");
        return;
      }
      setProfileMessage("Profil gespeichert.");
    } catch {
      setProfileError("Profil konnte nicht gespeichert werden.");
    } finally {
      setProfilePending(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordMessage(null);
    if (newPassword.length < 10 || newPassword.length > 128) {
      setPasswordError("Das neue Passwort muss zwischen 10 und 128 Zeichen enthalten.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Die neuen Passwörter stimmen nicht überein.");
      return;
    }

    setPasswordPending(true);
    try {
      const result = await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
      if (result.error) {
        setPasswordError("Passwort konnte nicht geändert werden. Prüfe dein aktuelles Passwort.");
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordMessage("Passwort geändert. Andere Sitzungen wurden beendet.");
    } catch {
      setPasswordError("Passwort konnte nicht geändert werden.");
    } finally {
      setPasswordPending(false);
    }
  }

  async function signOut() {
    setSignOutPending(true);
    try {
      await authClient.signOut();
    } finally {
      router.replace("/login");
      router.refresh();
      setSignOutPending(false);
    }
  }

  return (
    <article aria-labelledby="account-title" className="document-page settings-page">
      <p className="document-preview-label">ARBEITSBEREICH</p>
      <h1 className="document-title" id="account-title">Konto</h1>
      <section aria-label="Profil" className="account-section">
        <div className="account-identity">
          <div aria-label={`Initialen ${initials || "Konto"}`} className="account-avatar" role="img">{initials || "?"}</div>
          <div className="account-email-block">
            <strong>{user.email}</strong>
            <span data-verified={user.emailVerified}>{user.emailVerified ? "E-Mail bestätigt" : "E-Mail nicht bestätigt"}</span>
          </div>
        </div>
        <form className="account-form" onSubmit={(event) => void saveProfile(event)}>
          <label className="auth-field">
            <span>Anzeigename</span>
            <input autoComplete="name" maxLength={80} onChange={(event) => setName(event.currentTarget.value)} value={name} />
          </label>
          {(profileError || profileMessage) && <p className={profileError ? "auth-error" : "account-success"} role={profileError ? "alert" : "status"}>{profileError || profileMessage}</p>}
          <button className="account-action" disabled={profilePending || name.trim() === user.name} type="submit">
            {profilePending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} /> : <Save aria-hidden="true" size={15} />}
            Änderungen speichern
          </button>
        </form>
      </section>
      <section aria-labelledby="password-title" className="account-section">
        <div>
          <h2 className="settings-section-title" id="password-title">Passwort ändern</h2>
          <p className="settings-section-description">Andere aktive Sitzungen werden nach der Änderung beendet.</p>
        </div>
        <form className="account-form" onSubmit={(event) => void changePassword(event)}>
          <label className="auth-field"><span>Aktuelles Passwort</span><input autoComplete="current-password" name="currentPassword" onChange={(event) => setCurrentPassword(event.currentTarget.value)} required type="password" value={currentPassword} /></label>
          <label className="auth-field"><span>Neues Passwort</span><input autoComplete="new-password" maxLength={128} minLength={10} name="newPassword" onChange={(event) => setNewPassword(event.currentTarget.value)} required type="password" value={newPassword} /></label>
          <label className="auth-field"><span>Neues Passwort bestätigen</span><input autoComplete="new-password" maxLength={128} minLength={10} name="confirmPassword" onChange={(event) => setConfirmPassword(event.currentTarget.value)} required type="password" value={confirmPassword} /></label>
          {(passwordError || passwordMessage) && <p className={passwordError ? "auth-error" : "account-success"} role={passwordError ? "alert" : "status"}>{passwordError || passwordMessage}</p>}
          <button className="account-action" disabled={passwordPending || !currentPassword || !newPassword || !confirmPassword} type="submit">
            {passwordPending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} /> : <KeyRound aria-hidden="true" size={15} />}
            Passwort ändern
          </button>
        </form>
      </section>
      <section aria-label="Sitzung" className="account-section account-signout-section">
        <button className="account-action account-signout" disabled={signOutPending} onClick={() => void signOut()} type="button">
          {signOutPending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={15} /> : <LogOut aria-hidden="true" size={15} />}
          Abmelden
        </button>
      </section>
    </article>
  );
}