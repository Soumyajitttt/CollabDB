"use client";

import { useState } from "react";
import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { forgotPassword, resetPassword } from "@/lib/api";
import { CodeStep } from "./CodeStep";

/** Password field with the same show/hide eye as the sign in form. */
function NewPassword() {
  const [show, setShow] = useState(false);
  return (
    <div className="auth-password">
      <label>
        <span className="sr-only">New password</span>
        <input name="password" type={show ? "text" : "password"} placeholder="New password (8 or more characters)" required minLength={8} maxLength={72} autoComplete="new-password" />
      </label>
      <button type="button" className="auth-eye" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow(!show)}>
        {show ? <EyeSlashIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
      </button>
    </div>
  );
}

/** Email first, then code and new password together. */
export function ForgotPassword({ sent, setSent, onDone, onBack }: {
  sent: boolean;
  setSent: (sent: boolean) => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(call: () => Promise<{ error?: string }>) {
    setBusy(true);
    setError(null);
    const { error } = await call();
    setBusy(false);
    setError(error ?? null);
    return !error;
  }

  if (sent) {
    return (
      <CodeStep email={email} busy={busy} error={error} submitLabel="Set new password"
        onSubmit={async (f) => {
          if (await run(() => resetPassword({ email, code: String(f.get("code")), password: String(f.get("password")) }))) onDone();
        }}
        onResend={() => run(() => forgotPassword(email))}
        onBack={() => { setSent(false); setError(null); }}>
        <NewPassword />
      </CodeStep>
    );
  }

  return (
    <form className="auth-card" onSubmit={async (e) => { e.preventDefault(); if (await run(() => forgotPassword(email))) setSent(true); }}>
      <p className="auth-note">Enter your email and we’ll send a code to reset your password.</p>
      <label><span className="sr-only">Email</span><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Enter your email" required autoFocus autoComplete="email" /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "Please wait…" : "Send code"}</button>
      <button type="button" className="auth-link" onClick={onBack}>Back to sign in</button>
    </form>
  );
}