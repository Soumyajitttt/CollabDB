import * as Y from "yjs";
import type { RestorePreview } from "@collab/shared";
import { watchActivity, type ActivityEvent } from "./activity";

/** Cell values are JSON (string, number, boolean, null, or an array of strings), so this is enough. */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Turn `yt` into `text` by editing only the part that differs (keeps other people's concurrent typing intact). */
function setText(yt: Y.Text, text: string) {
  const cur = yt.toString();
  if (cur === text) return;
  let s = 0;
  while (s < cur.length && s < text.length && cur[s] === text[s]) s++;
  let e = 0;
  while (e < cur.length - s && e < text.length - s && cur[cur.length - 1 - e] === text[text.length - 1 - e]) e++;
  yt.delete(s, cur.length - s - e);
  yt.insert(s, text.slice(s, text.length - e));
}

const cloneValue = (v: unknown) => (v instanceof Y.Text ? new Y.Text(v.toString()) : v);

function cloneMap(m: Y.Map<unknown>): Y.Map<unknown> {
  const out = new Y.Map<unknown>();
  m.forEach((v, k) => out.set(k, cloneValue(v)));
  return out;
}

/** Make `cur` hold exactly the fields of `tgt`: set what differs, drop what the version did not have. */
function syncMap(cur: Y.Map<unknown>, tgt: Y.Map<unknown>) {
  tgt.forEach((tv, key) => {
    const cv = cur.get(key);
    if (tv instanceof Y.Text) {
      if (cv instanceof Y.Text) setText(cv, tv.toString());
      else cur.set(key, cloneValue(tv));
    } else if (!same(cv, tv)) {
      cur.set(key, tv);
    }
  });
  const extra: string[] = [];
  cur.forEach((_v, key) => { if (!tgt.has(key)) extra.push(key); });
  extra.forEach((k) => cur.delete(k));
}

/**
 * Roadmap "Restore ka algorithm": do NOT rewind history. Compare the current doc with the version and
 * make explicit set / soft-delete / restore operations on the current doc, so the result is an
 * ordinary new update that every client receives like any other edit.
 *
 * Call it inside ONE transaction on the live doc.
 *  - rows / columns that exist in the version: their fields are made equal to the version's
 *  - rows / columns created AFTER the version: soft-deleted (still there, can be restored by a later restore)
 */
export function applyVersion(current: Y.Doc, target: Y.Doc) {
  for (const name of ["rows", "columns"] as const) {
    const cur = current.getMap<Y.Map<unknown>>(name);
    const tgt = target.getMap<Y.Map<unknown>>(name);
    tgt.forEach((tm, key) => {
      const cm = cur.get(key);
      if (cm instanceof Y.Map) syncMap(cm, tm);
      else cur.set(key, cloneMap(tm));
    });
    const newer: string[] = [];
    cur.forEach((_m, key) => { if (!tgt.has(key)) newer.push(key); });
    for (const key of newer) {
      const cm = cur.get(key)!;
      if (cm.get("_deleted") !== true) cm.set("_deleted", true);
    }
  }
  syncMap(current.getMap("meta"), target.getMap("meta"));
}

/**
 * "What would this restore change?" Runs the real restore on a scratch copy of the live doc and counts the
 * resulting changes in human terms (cells, rows, columns). The live doc is never touched.
 */
export function previewRestore(current: Y.Doc, target: Y.Doc): RestorePreview {
  const scratch = new Y.Doc();
  try {
    Y.applyUpdate(scratch, Y.encodeStateAsUpdate(current));
    const events: ActivityEvent[] = [];
    const stop = watchActivity(scratch, (e) => events.push(...e));
    let changed = false;
    scratch.on("update", () => { changed = true; });
    scratch.transact(() => applyVersion(scratch, target), "preview");
    stop();
    const count = (pred: (k: string) => boolean) => events.filter((e) => pred(e.kind)).length;
    return {
      changed,
      total: events.length,
      cells: count((k) => k === "cell_edit"),
      rows: count((k) => k.startsWith("row_")),
      columns: count((k) => k.startsWith("column_")),
    };
  } finally {
    scratch.destroy();
  }
}
