"use client";

import { useEffect, useState } from "react";

const WAIT = 60;

/** A 6-digit code field with a resend button that counts down. Used by signup and password reset. */
export function CodeStep({ email, busy, error, submitLabel, onSubmit, onResend, onBack, children }: {
  email: string;
  busy: boolean;
  error: string | null;
  submitLabel: string;
  onSubmit: (form: FormData) => void;
  onResend: () => Promise<boolean>;
  onBack: () => void;
  children?: React.ReactNode;
}) {
  const [wait, setWait] = useState(WAIT);
  const [code, setCode] = useState("");

  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  return (
    <form className="auth-card" onSubmit={(e) => { e.preventDefault(); onSubmit(new FormData(e.currentTarget)); }}>
      <p className="auth-note">Enter the 6-digit code sent to <strong>{email}</strong>. Check your spam folder too.</p>
      <label>
        <span className="sr-only">Code</span>
        <input className="auth-code" name="code" inputMode="numeric" autoComplete="one-time-code" placeholder="000000"
          pattern="[0-9]{6}" required autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
      </label>
      {children}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "Please wait…" : submitLabel}</button>
      <button type="button" className="auth-link" disabled={busy || wait > 0}
        onClick={async () => { if (await onResend()) { setCode(""); setWait(WAIT); } }}>
        {wait > 0 ? `Resend code in ${wait}s` : "Resend code"}
      </button>
      <button type="button" className="auth-link" onClick={onBack}>Go back</button>
    </form>
  );
}
