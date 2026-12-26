import type { ActivityItem, VersionInfo } from "@collab/shared";

/**
 * In-memory only (gone on page reload). Panels show the last list at once, then refresh it in the background.
 * Keys include the user id, so one account never sees another's list.
 */
export const activityCache = new Map<string, ActivityItem[]>();
export const versionCache = new Map<string, VersionInfo[]>();