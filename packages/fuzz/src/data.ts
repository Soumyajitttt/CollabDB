/** Layer 1 run: N docs edit with the real helpers and swap updates in random order. Callers must mock nanoid. */
import * as Y from "yjs";


import { seedIfEmpty } from "../../../apps/web/lib/doc";
import { createUndoManager } from "../../../apps/web/lib/undo";
import { applyVersion } from "../../../apps/server/src/docs/restore";
import { resetIds } from "./ids";
import { EDIT_KINDS, applyEdit, checkInvariants, type Step } from "./model";

export const DATA_KINDS = [...EDIT_KINDS, ...EDIT_KINDS, "send", "send", "send", "send", "resend", "save", "restoreVersion"];

export function runData(n: number, steps: Step[]) {
  resetIds(1);
  const docs = Array.from({ length: n }, (_, i) => { const d = new Y.Doc(); d.clientID = i + 1; return d; });
  seedIfEmpty(docs[0]!);
  for (const d of docs.slice(1)) Y.applyUpdate(d, Y.encodeStateAsUpdate(docs[0]!));
  const undos = docs.map(createUndoManager);
  const stamps = new Set<string>();
  const wire: { to: number; update: Uint8Array }[] = [];
  let saved: Uint8Array | null = null;

  steps.forEach((s, i) => {
    const me = s.who % n;
    const doc = docs[me]!;
    if (s.kind === "send") {
      const to = s.a % n;
      wire.push({ to, update: Y.encodeStateAsUpdate(doc, Y.encodeStateVector(docs[to]!)) });
      // Deliver some earlier message, not necessarily the oldest: reordering.
      const [m] = wire.splice(s.b % wire.length, 1);
      Y.applyUpdate(docs[m!.to]!, m!.update, "remote");
    } else if (s.kind === "resend") {
      Y.applyUpdate(docs[s.a % n]!, Y.encodeStateAsUpdate(doc), "remote"); // duplicate delivery
    } else if (s.kind === "save") {
      saved = Y.encodeStateAsUpdate(doc);
    } else if (s.kind === "restoreVersion" && saved) {
      const version = new Y.Doc();
      Y.applyUpdate(version, saved);
      doc.transact(() => applyVersion(doc, version), "restore");
    } else applyEdit(doc, undos[me]!, s, stamps, i);
  });

  wire.forEach((m) => Y.applyUpdate(docs[m.to]!, m.update, "remote"));
  for (const from of docs) for (const to of docs) if (from !== to) Y.applyUpdate(to, Y.encodeStateAsUpdate(from), "remote");
  checkInvariants(docs, stamps, `${n} replicas`);
  undos.forEach((u) => u.destroy());
  docs.forEach((d) => d.destroy());
}
