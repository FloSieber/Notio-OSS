"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { NotioBrand } from "@/components/notio-brand";
import { authClient } from "@/lib/auth-client";

function safeReturnTo(value: string) {
  try {
    const target = new URL(value, window.location.origin);
    if (target.origin !== window.location.origin || target.pathname === "/login" || target.pathname.startsWith("/api/")) return "/";
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return "/";
  }
}

export function LoginForm({ returnTo }: { returnTo: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await authClient.signIn.email({ email: email.trim(), password, rememberMe: true });
      if (result.error) {
        setError("E-Mail-Adresse oder Passwort ist ungültig.");
        return;
      }
      router.replace(safeReturnTo(returnTo));
      router.refresh();
    } catch {
      setError("Anmeldung ist vorübergehend nicht verfügbar.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <section aria-labelledby="login-title" className="auth-panel">
        <NotioBrand />
        <h1 id="login-title">Anmelden</h1>
        <form className="auth-form" onSubmit={(event) => void submit(event)}>
          <label className="auth-field">
            <span>E-Mail-Adresse</span>
            <input
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              name="email"
              onChange={(event) => setEmail(event.currentTarget.value)}
              required
              type="email"
              value={email}
            />
          </label>
          <label className="auth-field">
            <span>Passwort</span>
            <span className="auth-password-field">
              <input
                autoComplete="current-password"
                name="password"
                onChange={(event) => setPassword(event.currentTarget.value)}
                required
                type={passwordVisible ? "text" : "password"}
                value={password}
              />
              <button
                aria-label={passwordVisible ? "Passwort verbergen" : "Passwort anzeigen"}
                className="auth-password-toggle"
                onClick={() => setPasswordVisible((visible) => !visible)}
                title={passwordVisible ? "Passwort verbergen" : "Passwort anzeigen"}
                type="button"
              >
                {passwordVisible ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}
              </button>
            </span>
          </label>
          {error && <p className="auth-error" role="alert">{error}</p>}
          <button className="auth-submit" disabled={pending} type="submit">
            {pending ? <LoaderCircle aria-hidden="true" className="auth-spinner" size={16} /> : null}
            Anmelden
          </button>
        </form>
      </section>
    </main>
  );
}