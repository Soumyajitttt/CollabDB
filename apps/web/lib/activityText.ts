import type { ActivityItem } from "@collab/shared";

const fmt = (v: unknown) => (v === null || v === undefined || v === "" ? "empty" : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "number" ? String(v) : `“${String(v)}”`);
const named = (s?: string) => (s ? `“${s}”` : "");

/** One line for the feed, without the person's name (the UI puts that first, in bold). */
export function describeActivity(item: Pick<ActivityItem, "kind" | "payload">): string {
  const p = item.payload;
  const where = p.rowLabel ? ` in ${named(p.rowLabel)}` : "";
  if (p.count && p.count > 1) {
    // One entry standing for many changes made in one go (a bulk insert, a paste).
    const n = p.count.toLocaleString("en-US");
    switch (item.kind) {
      case "row_add": return `added ${n} rows`;
      case "row_delete": return `deleted ${n} rows`;
      case "row_restore": return `restored ${n} rows`;
      case "row_move": return `moved ${n} rows`;
      case "cell_edit": return `changed ${n} cells`;
      default: return `made ${n} changes to columns`;
    }
  }
  switch (item.kind) {
    case "cell_overwrite":
      return `kept ${fmt(p.to)} in ${named(p.colName) || "a cell"}${where}: it replaced ${p.otherName ? `${p.otherName}’s` : "someone’s"} ${fmt(p.from)}, typed at the same time`;
    case "cell_edit":
      if (p.text) return `edited ${named(p.colName) || "a text cell"}${where}`;
      return `changed ${named(p.colName) || "a cell"}${where} from ${fmt(p.from)} to ${fmt(p.to)}`;
    case "row_add": return "added a row";
    case "row_delete": return p.rowLabel ? `deleted the row ${named(p.rowLabel)}` : "deleted a row";
    case "row_restore": return p.rowLabel ? `restored the row ${named(p.rowLabel)}` : "restored a row";
    case "row_move": return p.rowLabel ? `moved the row ${named(p.rowLabel)}` : "moved a row";
    case "column_add": return `added the column ${named(p.colName) || ""}`.trim();
    case "column_rename": return `renamed the column ${named(String(p.from ?? ""))} to ${named(String(p.to ?? ""))}`;
    case "column_type": return `changed the type of ${named(p.colName) || "a column"} from ${p.from} to ${p.to}`;
    case "column_delete": return `deleted the column ${named(p.colName) || ""}`.trim();
    case "column_restore": return `restored the column ${named(p.colName) || ""}`.trim();
    case "version_saved": return `saved the version ${named(p.label)}`;
    case "version_deleted": return `deleted the version ${named(p.label)}`;
    case "version_restored": return `restored the version ${named(p.label)}`;
    default: return "made a change";
  }
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}