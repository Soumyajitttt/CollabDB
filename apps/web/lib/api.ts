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

export async function registerUser(input: { email: string; password: string; name: string }): Promise<string | null> {
  try {
    const res = await fetch(SERVER_URL + "/auth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (res.ok) return null;
    if (res.status === 409) return "That email is already registered.";
    if (res.status === 429) return "Too many attempts. Wait a bit and try again.";
    if (res.status === 400) return "Check your details: valid email, password of at least 8 characters.";
    return "Could not create the account.";
  } catch {
    return "Cannot reach the server. Is it running?";
  }
}