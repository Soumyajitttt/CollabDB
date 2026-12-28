import { signOut } from "next-auth/react";
import type { ActivityItem, DocSummary, InvitationInfo, MemberInfo, RestorePreview, RestoreResult, VersionInfo } from "@collab/shared";

export const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4000";

/** Fresh short-lived token from our own /api/token route (needs a NextAuth session). */
export async function getToken(): Promise<string> {
  const res = await fetch("/api/token", { cache: "no-store" });
  if (!res.ok) throw new Error("not signed in");
  return ((await res.json()) as { token: string }).token;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`request failed (${status} ${code})`);
  }
}

async function serverFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  // Offline must fail at once, and a read on a dead connection must not spin forever. Writes get no time
  // limit: giving up on one that the server may still apply would be misleading.
  if (typeof navigator !== "undefined" && !navigator.onLine) throw new TypeError("offline");
  const signal = !init.method || init.method === "GET" ? AbortSignal.timeout(8000) : undefined;
  const token = await Promise.race([
    getToken(),
    new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
  ]);
  const res = await fetch(SERVER_URL + path, {
    ...init,
    signal,
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...init.headers },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    // The password was reset somewhere else: this login is over.
    if (body.error === "SESSION_REVOKED") void signOut({ callbackUrl: "/login" });
    throw new ApiError(res.status, body.error ?? "UNKNOWN");
  }
  return (await res.json()) as T;
}

export const listDocs = () => serverFetch<{ docs: DocSummary[] }>("/docs").then((r) => r.docs);
export const createDocument = (name: string) =>
  serverFetch<{ doc: DocSummary }>("/docs", { method: "POST", body: JSON.stringify({ name }) }).then((r) => r.doc);

export const deleteDocument = (docId: string) => serverFetch<{ ok: true }>(`/docs/${docId}`, { method: "DELETE" });

export const listMembers = (docId: string) =>
  serverFetch<{ members: MemberInfo[] }>(`/docs/${docId}/members`).then((r) => r.members);
export const addMember = (docId: string, email: string, role: "editor" | "viewer") =>
  serverFetch<{ member: MemberInfo; pending: boolean }>(`/docs/${docId}/members`, { method: "POST", body: JSON.stringify({ email, role }) }).then((r) => r.member);
export const listSentInvitations = (docId: string) =>
  serverFetch<{ invitations: MemberInfo[] }>(`/docs/${docId}/invitations`).then((r) => r.invitations);
export const cancelInvitation = (docId: string, userId: string) =>
  serverFetch<{ ok: true }>(`/docs/${docId}/invitations/${userId}`, { method: "DELETE" });
export const listInvitations = () => serverFetch<{ invitations: InvitationInfo[] }>("/invitations").then((r) => r.invitations);
export const acceptInvitation = (docId: string) => serverFetch<{ ok: true }>(`/invitations/${docId}/accept`, { method: "POST" });
export const rejectInvitation = (docId: string) => serverFetch<{ ok: true }>(`/invitations/${docId}`, { method: "DELETE" });
export const updateMemberRole = (docId: string, userId: string, role: "editor" | "viewer") =>
  serverFetch<{ ok: true }>(`/docs/${docId}/members/${userId}`, { method: "PATCH", body: JSON.stringify({ role }) });
export const removeMember = (docId: string, userId: string) =>
  serverFetch<{ ok: true }>(`/docs/${docId}/members/${userId}`, { method: "DELETE" });

export const listVersions = (docId: string) => serverFetch<{ versions: VersionInfo[] }>(`/docs/${docId}/versions`).then((r) => r.versions);
export const saveVersion = (docId: string, label: string) =>
  serverFetch<{ version: VersionInfo }>(`/docs/${docId}/versions`, { method: "POST", body: JSON.stringify(label.trim() ? { label } : {}) }).then((r) => r.version);
export const previewRestore = (docId: string, versionId: string) =>
  serverFetch<{ preview: RestorePreview }>(`/docs/${docId}/versions/${versionId}/preview`).then((r) => r.preview);
export const restoreVersion = (docId: string, versionId: string, saveCurrent = true) =>
  serverFetch<RestoreResult>(`/docs/${docId}/versions/${versionId}/restore`, { method: "POST", body: JSON.stringify({ saveCurrent }) });
export const deleteVersion = (docId: string, versionId: string) =>
  serverFetch<{ ok: true }>(`/docs/${docId}/versions/${versionId}`, { method: "DELETE" });
export const listActivity = (docId: string, limit = 50) =>
  serverFetch<{ items: ActivityItem[] }>(`/docs/${docId}/activity?limit=${limit}`).then((r) => r.items);

const AUTH_ERRORS: Record<string, string> = {
  EMAIL_TAKEN: "That email is already registered.",
  RATE_LIMITED: "Too many attempts. Wait a bit and try again.",
  COOLDOWN: "A code was sent recently. Wait a minute before asking again.",
  INVALID_CODE: "That code is not right.",
  CODE_EXPIRED: "That code has expired. Ask for a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong tries. Ask for a new code.",
  MAIL_FAILED: "We couldn’t send the email. Try again in a moment.",
  BAD_REQUEST: "Check your details: valid email, password of at least 8 characters.",
};

/** Signed-out calls. Returns the body, or a message the form can show. */
async function authPost<T = object>(path: string, body: unknown): Promise<Partial<T> & { error?: string }> {
  try {
    const res = await fetch(`${SERVER_URL}/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<T> & { error?: string };
    if (res.ok) return data;
    const code = res.status === 400 && !(data.error! in AUTH_ERRORS) ? "BAD_REQUEST" : data.error!;
    return { error: AUTH_ERRORS[code] ?? "Something went wrong. Try again." } as Partial<T> & { error: string };
  } catch {
    return { error: "Cannot reach the server. Is it running?" } as Partial<T> & { error: string };
  }
}

export const startSignup = (input: { email: string; password: string; name: string }) => authPost<{ signupId: string }>("/register", input);
export const verifySignup = (signupId: string, code: string) => authPost("/register/verify", { signupId, code });
export const resendSignup = (signupId: string) => authPost("/register/resend", { signupId });
export const forgotPassword = (email: string) => authPost("/forgot", { email });
export const resetPassword = (input: { email: string; code: string; password: string }) => authPost("/reset", input);
