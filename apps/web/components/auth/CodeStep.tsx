"use client";

import { useEffect, useState } from "react";
import { OtpInput } from "./OtpInput";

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
      <OtpInput value={code} onChange={setCode} />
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
