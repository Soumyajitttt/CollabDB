import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Test accounts and test data only: this deliberately ignores DATABASE_URL and your .env files,
// so it can never write to a real (e.g. Neon) database. Point E2E_DATABASE_URL at a throw-away one.
const db = process.env.E2E_DATABASE_URL ?? "postgres://collab:collab@localhost:5432/collabdb";
const secret = "e2e-only-secret-e2e-only-secret-e2e-only";
const web = "http://localhost:3100";
const api = "http://localhost:4100";
/** The server writes emailed codes here instead of sending them. */
export const outbox = join(tmpdir(), "collabdb-e2e-outbox.jsonl");

export default defineConfig({
  testDir: "e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  workers: 1,
  use: {
    baseURL: web,
    trace: "retain-on-failure",
    launchOptions: process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox", "--no-zygote"] }
      : {},
  },
  webServer: [
    {
      command: "npm run start -w apps/server",
      url: `${api}/health`,
      reuseExistingServer: false,
      env: { DATABASE_URL: db, JWT_SECRET: secret, PORT: "4100", WEB_ORIGIN: web, BCRYPT_COST: "4", REDIS_URL: "", MAIL_OUTBOX: outbox, AUTH_RATE_BURST: "100" },
    },
    {
      command: "npm run build -w apps/web && npm exec -w apps/web -- next start -p 3100",
      url: `${web}/login`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXTAUTH_URL: web, NEXTAUTH_SECRET: secret, JWT_SECRET: secret,
        AUTH_SERVER_URL: api, NEXT_PUBLIC_SERVER_URL: api,
      },
    },
  ],
});
