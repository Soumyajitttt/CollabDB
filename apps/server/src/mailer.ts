import { appendFile } from "node:fs/promises";
import type { Config } from "./config";

export interface Mail { to: string; subject: string; code: string; minutes: number }
export type Mailer = (mail: Mail) => Promise<void>;

const text = (m: Mail) =>
  `Your CollabDB code is ${m.code}\n\nIt works for ${m.minutes} minutes. If you did not ask for it, ignore this email.`;

const html = (m: Mail) =>
  `<p>Your CollabDB code is</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${m.code}</p>` +
  `<p>It works for ${m.minutes} minutes. If you did not ask for it, ignore this email.</p>`;

export function createMailer(config: Config, log: (m: string) => void): Mailer {
  const { BREVO_API_KEY: key, MAIL_FROM: from, MAIL_OUTBOX: outbox } = config;
  if (key && from) {
    return async (m) => {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          sender: { email: from, name: "CollabDB" },
          to: [{ email: m.to }],
          subject: m.subject,
          textContent: text(m),
          htmlContent: html(m),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Brevo ${res.status}: ${await res.text()}`);
    };
  }
  // Development and tests only (config.ts refuses to start a live server without Brevo).
  return async (m) => {
    if (outbox) await appendFile(outbox, JSON.stringify(m) + "\n");
    else log(`mail to ${m.to}: code ${m.code}`);
  };
}
