"use client";

import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import gsap from "gsap";
import { EyeIcon, EyeSlashIcon } from "@heroicons/react/24/outline";
import { resendSignup, startSignup, verifySignup } from "@/lib/api";
import { CodeStep } from "@/components/auth/CodeStep";
import { ForgotPassword } from "@/components/auth/ForgotPassword";
import { useCardSwap } from "@/components/auth/useCardSwap";

// Free to use under the Pexels licence: https://www.pexels.com/license/
const SLIDES = [3184663, 3184354, 3183151, 3184359].map(
  (id) => `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&fit=crop&w=900&h=1100`,
);

function Slideshow() {
  const [active, setActive] = useState(0);

  // restarts after every change, so picking a slide gives it the full time
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = setTimeout(() => setActive((active + 1) % SLIDES.length), 5000);
    return () => clearTimeout(t);
  }, [active]);

  return (
    <div className="auth-show">
      {SLIDES.map((src, i) => (
        <img key={src} src={src} alt="" className={i === active ? "on" : undefined} />
      ))}
      <div className="auth-dots">
        {SLIDES.map((src, i) => (
          <button key={src} type="button" aria-label={`Show photo ${i + 1}`} aria-current={i === active} onClick={() => setActive(i)} />
        ))}
      </div>
    </div>
  );
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [mode, setMode] = useState<"signin" | "register">("signin");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState<{ signupId: string; email: string; password: string } | null>(null);
  const [forgot, setForgot] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const stage = useCardSwap(forgot ? (resetSent ? "reset" : "forgot") : pending ? "code" : "main");
  const [notice, setNotice] = useState<string | null>(null);
  const nameRef = useRef<HTMLLabelElement>(null);
  const shownMode = useRef(mode);

  // slide the name field open or closed, and fade in the text that changed
  useLayoutEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    const field = nameRef.current!;
    const open = mode === "register";
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    gsap.set(field, { overflow: "hidden" });
    gsap.to(field, {
      height: open ? "auto" : 0, marginBottom: open ? 0 : -14, autoAlpha: open ? 1 : 0,
      duration: still ? 0 : 0.45, ease: "power3.inOut", overwrite: true,
      // let the focus ring show once the field is fully open
      onComplete: () => { if (open) gsap.set(field, { overflow: "visible" }); },
    });
    gsap.fromTo(document.querySelectorAll("[data-swap]"), { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: still ? 0 : 0.4, delay: still ? 0 : 0.1, ease: "power2.out", overwrite: true });
  }, [mode]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email") ?? "");
    const password = String(f.get("password") ?? "");
    setBusy(true);
    setShowPassword(false);
    setError(null);
    setNotice(null);
    if (mode === "register") {
      const started = await startSignup({ email, password, name: String(f.get("name") ?? "") });
      setBusy(false);
      if (!started.signupId) return setError(started.error ?? "Could not create the account.");
      return setPending({ signupId: started.signupId, email, password });
    }
    await enter(email, password);
  }

  async function enter(email: string, password: string) {
    const res = await signIn("credentials", { email, password, redirect: false });
    setBusy(false);
    if (!res || res.error) return setError("Wrong email or password.");
    const next = params.get("callbackUrl");
    router.push(next && next.startsWith("/") ? next : "/");
    router.refresh();
  }

  async function verify(f: FormData) {
    setBusy(true);
    setError(null);
    const { error } = await verifySignup(pending!.signupId, String(f.get("code")));
    if (error) {
      setBusy(false);
      return setError(error);
    }
    await enter(pending!.email, pending!.password);
  }

  return (
    <main className="auth">
      <section className="auth-side">
        <span className="brand">CollabDB</span>
        <div className="auth-center">
          <h1>Work on it together</h1>
          <p className="auth-sub" data-swap>{forgot ? "Reset your password." : pending ? "Verify your email." : mode === "signin" ? "Sign in to your tables." : "Create an account."}</p>
          <div ref={stage}>
          {pending && (
            <CodeStep email={pending.email} busy={busy} error={error} submitLabel="Verify and create account"
              onSubmit={verify}
              onResend={async () => {
                const { error } = await resendSignup(pending.signupId);
                setError(error ?? null);
                return !error;
              }}
              onBack={() => { setPending(null); setError(null); }} />
          )}
          {forgot && (
            <ForgotPassword
              sent={resetSent}
              setSent={setResetSent}
              onBack={() => { setForgot(false); setResetSent(false); }}
              onDone={() => { setForgot(false); setResetSent(false); setNotice("Password changed. Sign in with the new one."); }} />
          )}
          <form className="auth-card" onSubmit={submit} style={pending || forgot ? { display: "none" } : undefined}>
            {/* always rendered so it can animate; disabled while hidden so it is not required */}
            <label ref={nameRef} className="auth-name">
              <span className="sr-only">Name</span>
              <input name="name" placeholder="Enter your name" required disabled={mode !== "register"} maxLength={100} autoComplete="name" />
            </label>
            <label><span className="sr-only">Email</span><input name="email" type="email" placeholder="Enter your email" required autoComplete="email" /></label>
            <div className="auth-password">
              <label>
                <span className="sr-only">Password</span>
                <input name="password" type={showPassword ? "text" : "password"} placeholder="Enter your password" required minLength={mode === "register" ? 8 : 1} maxLength={72}
                  autoComplete={mode === "register" ? "new-password" : "current-password"} />
              </label>
              <button type="button" className="auth-eye" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeSlashIcon aria-hidden="true" /> : <EyeIcon aria-hidden="true" />}
              </button>
            </div>
            {mode === "signin" && (
              <button type="button" className="auth-link auth-forgot" onClick={() => { setForgot(true); setError(null); setNotice(null); }}>Forgot password?</button>
            )}
            {notice && <p className="auth-note" role="status">{notice}</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy}><span className="inline-block" data-swap>{busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Create account"}</span></button>
            <span className="auth-or">OR</span>
            <button type="button" className="btn ghost" onClick={() => { setMode(mode === "signin" ? "register" : "signin"); setError(null); }}>
              <span className="inline-block" data-swap>{mode === "signin" ? "New here? Create an account" : "Have an account? Sign in"}</span>
            </button>
          </form>
          </div>
        </div>
      </section>
      <Slideshow />
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}