import { z } from "zod";

export const Email = z.string().trim().toLowerCase().email().max(254);
// bcrypt only uses the first 72 bytes, so cap the password there.
export const Password = z.string().min(8).max(72);

export const RegisterBody = z.object({ email: Email, password: Password, name: z.string().trim().min(1).max(100) });
export const LoginBody = z.object({ email: Email, password: z.string().min(1).max(72) });
export const CreateDocBody = z.object({ name: z.string().trim().min(1).max(100) });

export interface PublicUser { id: string; email: string; name: string }
export interface DocSummary { id: string; name: string; role: "owner" | "editor" | "viewer"; createdAt: string }

export const MemberRole = z.enum(["editor", "viewer"]);
export const AddMemberBody = z.object({ email: Email, role: MemberRole });
export const UpdateMemberBody = z.object({ role: MemberRole });
export const DocIdParam = z.string().uuid();

export interface MemberInfo { userId: string; email: string; name: string; role: "owner" | "editor" | "viewer" }

// ---- version history and activity (Week 4) ----
export const SaveVersionBody = z.object({ label: z.string().trim().max(100).optional() });
/** Postgres BIGSERIAL ids arrive in the URL as digits. */
export const VersionIdParam = z.coerce.number().int().positive();
export const ActivityQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

export interface VersionInfo { id: string; label: string; createdAt: string; createdBy: string | null }

export const ACTIVITY_KINDS = [
  "cell_edit", "row_add", "row_delete", "row_restore", "row_move",
  "column_add", "column_rename", "column_type", "column_delete", "column_restore",
  "version_saved", "version_restored",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** What the server stores in activity.payload (values are shortened to 80 characters). */
export interface ActivityPayload {
  rowId?: string;
  colId?: string;
  colName?: string;
  rowLabel?: string;
  from?: string | number | boolean | null;
  to?: string | number | boolean | null;
  text?: boolean; // the edit was typing in a long-text cell
  label?: string; // version label
}
export interface ActivityItem { id: string; kind: ActivityKind; payload: ActivityPayload; createdAt: string; userId: string | null; userName: string | null }
