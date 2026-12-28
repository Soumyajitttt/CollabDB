"use client";

/** Six boxes drawn over one real input, so paste, phone autofill and backspace work as usual. */
export function OtpInput({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const toEnd = (el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length);
  return (
    <div className="otp">
      <input name="code" aria-label="Code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required autoFocus
        value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        onSelect={(e) => toEnd(e.currentTarget)} />
      {Array.from({ length: 6 }, (_, i) => (
        <span key={i} aria-hidden="true" className={`otp-box${value[i] ? " filled" : ""}${i === Math.min(value.length, 5) ? " next" : ""}`}>
          {value[i]}
        </span>
      ))}
    </div>
  );
}
