import { existsSync, readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { outbox } from "../playwright.config";

async function emailedCode(email: string) {
  let code = "";
  await expect.poll(() => {
    const mails = existsSync(outbox) ? readFileSync(outbox, "utf8").split("\n").slice(0, -1) : []; // complete lines only
    code = mails.map((l) => JSON.parse(l)).findLast((m) => m.to === email)?.code ?? "";
    return code;
  }).toMatch(/^\d{6}$/);
  return code;
}

async function person(browser: Browser, name: string) {
  const context = await browser.newContext(); // its own cookies and IndexedDB, like another device
  const page = await context.newPage();
  const email = `e2e-${crypto.randomUUID()}@test.dev`;
  await page.goto("/login");
  await page.getByRole("button", { name: "New here? Create an account" }).click();
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("test-password-123");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByLabel("Code").fill(await emailedCode(email));
  await page.getByRole("button", { name: "Verify and create account" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  return { context, page, email };
}

async function createTable(page: Page, name: string) {
  await page.getByLabel("New table name").fill(name);
  await page.getByRole("button", { name: "Create table" }).click();
  await expect(page.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
}

const cell = (page: Page, row: number, col: number) => page.locator(`[role="row"][aria-rowindex="${row}"] [role="gridcell"]`).nth(col);
const status = (page: Page) => page.locator("header [role=status]");
const rows = (page: Page) => page.locator('[role="row"][aria-rowindex]');

async function type(page: Page, row: number, text: string) {
  await cell(page, row, 0).dblclick();
  const input = cell(page, row, 0).locator("input.editor");
  await input.fill(text);
  await input.press("Enter");
  await expect(cell(page, row, 0)).toContainText(text);
}

test("two people edit offline, reconnect, and both keep everything after a reload", async ({ browser }) => {
  const ann = await person(browser, "Ann");
  const bob = await person(browser, "Bob");
  await createTable(ann.page, "Offline merge");
  await ann.page.getByRole("link", { name: "Offline merge" }).click();
  await expect(rows(ann.page)).toHaveCount(3);
  await ann.page.getByRole("button", { name: "Share" }).click();
  await ann.page.getByLabel("Email", { exact: true }).fill(bob.email);
  await ann.page.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(ann.page.getByRole("dialog").getByText(bob.email)).toBeVisible();
  await ann.page.getByRole("button", { name: "Done", exact: true }).click();

  await bob.page.goto(new URL("/invitations", ann.page.url()).href);
  await bob.page.getByRole("button", { name: "Accept" }).click();
  await expect(bob.page.getByRole("status")).toContainText("You joined");

  await bob.page.goto(ann.page.url());
  await expect(rows(bob.page)).toHaveCount(3);
  await expect(status(bob.page)).toHaveText("Synced");

  for (const p of [ann.page, bob.page]) {
    await p.goto(`${p.url().split("?")[0]}?offline=1`); // shows the testing-only disconnect button
    await expect(status(p)).toHaveText("Synced");
    await p.getByRole("button", { name: "Go offline" }).click();
    await expect(status(p)).toContainText("Offline");
  }
  await type(ann.page, 1, "Ann was here");
  await ann.page.getByRole("button", { name: "Add row" }).click();
  await type(bob.page, 2, "Bob was here");
  await cell(bob.page, 3, 3).getByRole("checkbox").check();
  await expect(cell(bob.page, 1, 0)).not.toContainText("Ann was here"); // really disconnected

  for (const p of [ann.page, bob.page]) await p.getByRole("button", { name: "Go online" }).click();

  const merged = async (p: Page) => {
    await expect(status(p)).toHaveText("Synced");
    await expect(rows(p)).toHaveCount(4);
    await expect(cell(p, 1, 0)).toContainText("Ann was here");
    await expect(cell(p, 2, 0)).toContainText("Bob was here");
    await expect(cell(p, 3, 3).getByRole("checkbox")).toBeChecked();
  };
  for (const p of [ann.page, bob.page]) await merged(p);
  for (const p of [ann.page, bob.page]) {
    await p.reload();
    await merged(p);
  }
  await ann.context.close();
  await bob.context.close();
});

test("offline table list: a table never opened here says so instead of opening empty", async ({ browser }) => {
  const { page, context } = await person(browser, "Cara");
  await createTable(page, "Opened");
  await createTable(page, "Never opened");
  await page.getByRole("link", { name: /^Opened/ }).click();
  await expect(status(page)).toHaveText("Synced");
  await page.getByRole("link", { name: /^(← Tables|All tables)$/ }).click();
  await expect(page.getByRole("link", { name: /^Never opened/ })).toBeVisible();

  await page.route("http://localhost:4100/**", (r) => r.abort()); // the sync server is unreachable
  await page.reload();
  await expect(page.getByText("Showing the list saved on")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Opened/ })).toBeVisible();
  await page.getByRole("button", { name: /Never opened/ }).click();
  await expect(page.getByText("This table isn’t saved on this device")).toBeVisible();
  await context.close();
});