import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import type { Pool } from "pg";
import type { ActivityKind, ActivityPayload } from "@collab/shared";
import { watchActivity, type ActivityEvent } from "./activity";

export interface DocManagerOptions {
  flushMs: number;
  evictAfterMs: number;
  /** Delay before retrying a failed write (default 1000). */
  retryMs?: number;
  /** Compact after this many rows in `updates` (default 500). */
  compactEvery?: number;
  /** ... or after this long if there is anything to fold (default 5 min). */
  compactIntervalMs?: number;
  /** Edits to the same cell by the same person within this window become ONE activity entry (default 5 s). */
  activityWindowMs?: number;
  log?: (msg: string) => void;
}

type AckFn = () => void;

interface Batch {
  updates: Uint8Array[];
  acks: AckFn[];
  userId: string | null;
}

/** One active document: the live Y.Doc plus everything needed to persist it. */
interface OpenActivity { id: string | null; at: number; payload: ActivityPayload; from?: string }

/**
 * One update that changes more than this many things of the same kind (10,000 rows from a bulk insert, a big
 * paste) is ONE feed entry with a count. Otherwise a single click writes thousands of rows, the feed becomes
 * unreadable, and every later entry waits behind them in the write queue.
 */
const COLLAPSE_ABOVE = 5;

export function collapseBulk(events: ActivityEvent[]): ActivityEvent[] {
  const byKind = new Map<ActivityKind, ActivityEvent[]>();
  for (const ev of events) byKind.set(ev.kind, [...(byKind.get(ev.kind) ?? []), ev]);
  const out: ActivityEvent[] = [];
  for (const [kind, list] of byKind) {
    if (list.length > COLLAPSE_ABOVE) out.push({ kind, payload: { count: list.length } });
    else out.push(...list);
  }
  return out;
}

export class ManagedDoc {
  readonly doc = new Y.Doc();
  /** Live cursors / who is here. Never persisted. */
  readonly awareness: Awareness;
  /** Which socket (and user) owns each awareness client id, so nobody can speak for someone else. */
  awarenessOwners = new Map<number, { socketId: string; userId: string }>();
  awarenessWired = false;
  /** Who caused the change being applied right now (set only while applying), so activity can be attributed. */
  actor: string | null = null;
  activityOpen = new Map<string, OpenActivity>();
  /** Who wrote each cell's current value, to name both sides of an overwrite. Lost on eviction. */
  cellAuthor = new Map<string, string>();
  activityChain: Promise<void> = Promise.resolve();
  stopActivity: (() => void) | null = null;
  /** Rows in `updates` since the last snapshot. */
  rowsSinceSnapshot = 0;
  lastCompactAt = Date.now();
  clients = 0;
  /** The table was deleted: nothing about it may be written any more. */
  discarded = false;
  seq = 0; // last seq written (or loaded)
  batch: Batch | null = null;
  flushTimer: ReturnType<typeof setTimeout> | null = null;
  evictTimer: ReturnType<typeof setTimeout> | null = null;
  retryTimer: ReturnType<typeof setTimeout> | null = null;
  chain: Promise<void> = Promise.resolve();
  /** Batches whose INSERT failed; retried before newer ones so seq order is kept. */
  failed: Batch[] = [];

  constructor(readonly id: string) {
    this.awareness = new Awareness(this.doc);
    this.awareness.setLocalState(null); // the server itself is not a participant
  }

  get hasPendingWrites() {
    return this.batch !== null || this.failed.length > 0;
  }
}

/**
 * In-memory Y.Doc per active document.
 *  - load:    latest snapshot + every update after it
 *  - write:   updates in a short window are merged into ONE `updates` row
 *  - evict:   docs with no clients are dropped after `evictAfterMs` (once flushed)
 */
export class DocManager {
  private docs = new Map<string, ManagedDoc>();
  private loading = new Map<string, Promise<ManagedDoc>>();
  private closed = false;

  private compactTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private pool: Pool, private opts: DocManagerOptions) {
    const every = opts.compactIntervalMs ?? 5 * 60_000;
    this.compactTimer = setInterval(() => {
      for (const md of this.docs.values()) {
        if (md.rowsSinceSnapshot > 0 && Date.now() - md.lastCompactAt >= every) void this.compact(md);
      }
    }, Math.max(50, Math.min(every / 2, 30_000)));
    this.compactTimer.unref();
  }

  get activeDocs() {
    return this.docs.size;
  }

  /** Join: load if needed and count this client. Pair with release(). */
  async acquire(docId: string): Promise<ManagedDoc> {
    let pending = this.loading.get(docId);
    if (!pending && !this.docs.has(docId)) {
      pending = this.load(docId).finally(() => this.loading.delete(docId));
      this.loading.set(docId, pending);
    }
    const md = this.docs.get(docId) ?? (await pending!);
    if (md.evictTimer) clearTimeout(md.evictTimer);
    md.evictTimer = null;
    md.clients++;
    return md;
  }

  release(docId: string) {
    const md = this.docs.get(docId);
    if (!md) return;
    md.clients = Math.max(0, md.clients - 1);
    if (md.clients === 0) this.scheduleEvict(md);
  }

  get(docId: string) {
    return this.docs.get(docId);
  }

  private async load(docId: string): Promise<ManagedDoc> {
    const md = new ManagedDoc(docId);
    const snap = await this.pool.query<{ state: Buffer; up_to_seq: string }>(
      "SELECT state, up_to_seq FROM snapshots WHERE doc_id = $1 ORDER BY up_to_seq DESC LIMIT 1",
      [docId],
    );
    let after = 0;
    if (snap.rows[0]) {
      Y.applyUpdate(md.doc, snap.rows[0].state);
      after = Number(snap.rows[0].up_to_seq);
      md.seq = after;
    }
    const ups = await this.pool.query<{ seq: string; update: Buffer }>(
      "SELECT seq, update FROM updates WHERE doc_id = $1 AND seq > $2 ORDER BY seq",
      [docId, after],
    );
    md.doc.transact(() => {
      for (const r of ups.rows) {
        Y.applyUpdate(md.doc, r.update);
        md.seq = Number(r.seq);
      }
    });
    md.rowsSinceSnapshot = ups.rows.length;
    // Attached AFTER loading, so replaying history does not create activity entries.
    md.stopActivity = watchActivity(md.doc, (events) => this.onActivity(md, events));
    this.docs.set(docId, md);
    return md;
  }

  /**
   * Apply a client update. Returns whether it changed the doc (a duplicate changes nothing,
   * so the caller can skip broadcasting). `onPersisted` runs once the bytes are in Postgres.
   */
  applyUpdate(md: ManagedDoc, update: Uint8Array, userId: string | null, onPersisted: AckFn): boolean {
    let changed = false;
    const mark = () => { changed = true; };
    md.doc.on("update", mark);
    md.actor = userId;
    try {
      Y.applyUpdate(md.doc, update, "client");
    } finally {
      md.doc.off("update", mark);
      md.actor = null;
    }
    // An update with missing dependencies parks in pendingStructs without firing 'update'.
    // Persist it anyway so a restart doesn't lose it.
    const parked = md.doc.store.pendingStructs !== null || md.doc.store.pendingDs !== null;

    if (changed || parked) {
      this.enqueue(md, update, userId, onPersisted);
    } else if (md.batch) {
      md.batch.acks.push(onPersisted); // duplicate, but the original may not be durable yet
    } else if (md.failed.length) {
      md.failed[md.failed.length - 1]!.acks.push(onPersisted);
    } else {
      onPersisted();
    }
    return changed || parked;
  }

  private enqueue(md: ManagedDoc, update: Uint8Array, userId: string | null, onPersisted: AckFn) {
    if (!md.batch) md.batch = { updates: [], acks: [], userId };
    md.batch.updates.push(update);
    md.batch.acks.push(onPersisted);
    if (!md.flushTimer) md.flushTimer = setTimeout(() => void this.flush(md), this.opts.flushMs);
  }

  /** The table was deleted: forget the in-memory copy without writing it. */
  async discard(docId: string) {
    const md = this.docs.get(docId) ?? (await this.loading.get(docId));
    if (!md) return;
    md.discarded = true;
    for (const t of [md.flushTimer, md.evictTimer, md.retryTimer]) if (t) clearTimeout(t);
    md.flushTimer = md.evictTimer = md.retryTimer = null;
    md.batch = null;
    md.failed = [];
    md.stopActivity?.();
    md.stopActivity = null;
    this.docs.delete(docId);
    await md.chain;
    await md.activityChain;
    md.awareness.destroy();
    md.doc.destroy();
  }

  /** Load the doc for the duration of `fn` (used by REST handlers when nobody has the doc open). */
  async withDoc<T>(docId: string, fn: (md: ManagedDoc) => Promise<T>): Promise<T> {
    const md = await this.acquire(docId);
    try {
      return await fn(md);
    } finally {
      this.release(docId);
    }
  }

  /**
   * Change the doc from the server side (restore). The change is stored like any client update and
   * returned so the caller can broadcast it. `quiet` = no per-cell activity entries (restore logs one summary).
   */
  mutate(md: ManagedDoc, fn: () => void, userId: string | null, origin = "server", quiet = false): Uint8Array | null {
    const captured: Uint8Array[] = [];
    const grab = (u: Uint8Array) => { captured.push(u); };
    md.doc.on("update", grab);
    md.actor = quiet ? null : userId;
    try {
      md.doc.transact(fn, origin);
    } finally {
      md.doc.off("update", grab);
      md.actor = null;
    }
    if (captured.length === 0) return null;
    const update = captured.length === 1 ? captured[0]! : Y.mergeUpdates(captured);
    this.enqueue(md, update, userId, () => {});
    return update;
  }

  // ---- activity feed ----

  private onActivity(md: ManagedDoc, events: ActivityEvent[]) {
    const userId = md.actor;
    if (!userId) return; // not caused by a person (loading, restore, server work)
    const window = this.opts.activityWindowMs ?? 5000;
    const now = Date.now();
    for (const [k, o] of md.activityOpen) if (now - o.at >= window) md.activityOpen.delete(k);
    for (const ev of events) if (ev.clash) this.noteOverwrite(md, userId, ev);
    const edits = events.filter((ev) => !ev.clash);
    for (const ev of edits) {
      if (ev.kind !== "cell_edit") continue;
      const cell = `|${ev.payload.rowId}|${ev.payload.colId}`;
      md.cellAuthor.set(cell, userId);
      // Someone else wrote here: earlier entries are closed, nobody's next edit may fold into them.
      for (const k of md.activityOpen.keys()) if (k.endsWith(cell) && k !== userId + cell) md.activityOpen.delete(k);
    }
    for (const ev of collapseBulk(edits)) {
      // Typing must not create one entry per keystroke: merge edits to the same cell inside the window.
      const key = ev.kind === "cell_edit" && ev.payload.rowId !== undefined ? `${userId}|${ev.payload.rowId}|${ev.payload.colId}` : null;
      const open = key ? md.activityOpen.get(key) : undefined;
      if (open) {
        open.payload.to = ev.payload.to;
        open.at = now;
        if (ev.raw && open.from === ev.raw.to) {
          // Changed and changed back: nothing happened, so no entry (not "from h to h").
          md.activityOpen.delete(key!);
          this.queueActivity(md, async () => {
            if (open.id !== null) await this.pool.query("DELETE FROM activity WHERE id = $1", [open.id]);
          });
          continue;
        }
        this.queueActivity(md, async () => {
          if (open.id !== null) await this.pool.query("UPDATE activity SET payload = $2, created_at = now() WHERE id = $1", [open.id, open.payload]);
        });
        continue;
      }
      const entry: OpenActivity = { id: null, at: now, payload: ev.payload, from: ev.raw?.from };
      if (key) md.activityOpen.set(key, entry);
      this.queueActivity(md, async () => {
        const r = await this.pool.query<{ id: string }>(
          "INSERT INTO activity (doc_id, user_id, kind, payload) VALUES ($1, $2, $3, $4) RETURNING id",
          [md.id, userId, ev.kind, entry.payload],
        );
        entry.id = r.rows[0]!.id;
      });
    }
  }

  /** "X's value was kept over Y's", attributed to whoever wrote the kept one. */
  private noteOverwrite(md: ManagedDoc, userId: string, ev: ActivityEvent) {
    const cell = `|${ev.payload.rowId}|${ev.payload.colId}`;
    const before = md.cellAuthor.get(cell);
    const winner = ev.clash === "won" ? userId : (before ?? null);
    const loser = ev.clash === "won" ? before : userId;
    if (winner === loser) return; // the same person on two devices
    md.activityOpen.delete(userId + cell);
    this.queueActivity(md, async () => {
      const r = loser ? await this.pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [loser]) : null;
      await this.pool.query("INSERT INTO activity (doc_id, user_id, kind, payload) VALUES ($1, $2, $3, $4)",
        [md.id, winner, "cell_overwrite", { ...ev.payload, otherId: loser, otherName: r?.rows[0]?.name }]);
    });
  }

  /** A single summary entry (version saved / restored). Never merged. */
  logActivity(md: ManagedDoc, userId: string | null, kind: ActivityKind, payload: ActivityPayload) {
    this.queueActivity(md, async () => {
      await this.pool.query("INSERT INTO activity (doc_id, user_id, kind, payload) VALUES ($1, $2, $3, $4)", [md.id, userId, kind, payload]);
    });
  }

  private queueActivity(md: ManagedDoc, job: () => Promise<void>) {
    // Activity is best effort: a failure here must never break editing.
    md.activityChain = md.activityChain.then(job).catch((e) => this.opts.log?.(`activity write failed: ${(e as Error).message}`));
  }

  /** Wait until every activity write queued so far is in the database (used by tests and shutdown). */
  activityIdle(md: ManagedDoc) {
    return md.activityChain;
  }

  /** Write the current batch. Serialized per doc so seq numbers stay in order. */
  flush(md: ManagedDoc): Promise<void> {
    if (md.flushTimer) clearTimeout(md.flushTimer);
    md.flushTimer = null;
    md.chain = md.chain.then(() => this.writePending(md)).then(() => this.maybeCompact(md));
    return md.chain;
  }

  private async maybeCompact(md: ManagedDoc) {
    if (md.rowsSinceSnapshot >= (this.opts.compactEvery ?? 500)) await this.compactNow(md);
  }

  /** Fold every row of `updates` into one snapshot. Safe to call any time; runs in the doc's write queue. */
  compact(md: ManagedDoc): Promise<void> {
    md.chain = md.chain.then(() => this.writePending(md)).then(() => this.compactNow(md));
    return md.chain;
  }

  /**
   * Roadmap section 6: snapshot = encodeStateAsUpdate, then drop the rows it covers, in ONE
   * transaction guarded by an advisory lock so two processes never compact the same doc together.
   * Assumes one process owns a document at a time (as the rest of the server does).
   */
  private async compactNow(md: ManagedDoc) {
    if (md.discarded || md.rowsSinceSnapshot === 0 || md.batch || md.failed.length > 0) return; // nothing to fold, or not all persisted yet
    const upTo = md.seq;
    // May include edits that are applied in memory but not written yet. That is harmless: they get a
    // higher seq and are re-applied on load, and applying an update twice changes nothing.
    const state = Y.encodeStateAsUpdate(md.doc);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [md.id]);
      await client.query("INSERT INTO snapshots (doc_id, state, up_to_seq, is_auto) VALUES ($1, $2, $3, true)", [md.id, Buffer.from(state), upTo]);
      await client.query("DELETE FROM updates WHERE doc_id = $1 AND seq <= $2", [md.id, upTo]);
      await client.query("DELETE FROM snapshots WHERE doc_id = $1 AND is_auto AND up_to_seq < $2", [md.id, upTo]); // keep manual versions (Week 4)
      await client.query("COMMIT");
      md.rowsSinceSnapshot = 0;
      md.lastCompactAt = Date.now();
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      this.opts.log?.(`compaction failed for ${md.id}: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }

  private async writePending(md: ManagedDoc) {
    if (md.discarded) return;
    if (md.batch) {
      md.failed.push(md.batch);
      md.batch = null;
    }
    while (md.failed.length) {
      const b = md.failed[0]!;
      const merged = b.updates.length === 1 ? b.updates[0]! : Y.mergeUpdates(b.updates);
      try {
        await this.insertUpdate(md, merged, b.userId);
      } catch (e) {
        if (md.discarded) return;
        this.opts.log?.(`persist failed for ${md.id}: ${(e as Error).message}; retrying`);
        if (!md.retryTimer) {
          md.retryTimer = setTimeout(() => {
            md.retryTimer = null;
            void this.flush(md);
          }, this.opts.retryMs ?? 1000);
        }
        return; // stays in md.failed, retried in order
      }
      md.failed.shift();
      md.rowsSinceSnapshot++;
      b.acks.forEach((a) => a());
    }
  }

  private async insertUpdate(md: ManagedDoc, update: Uint8Array, userId: string | null) {
    for (let attempt = 0; ; attempt++) {
      const seq = md.seq + 1;
      try {
        await this.pool.query("INSERT INTO updates (doc_id, seq, update, user_id) VALUES ($1, $2, $3, $4)", [
          md.id, seq, Buffer.from(update), userId,
        ]);
        md.seq = seq;
        return;
      } catch (e) {
        // Unique (doc_id, seq) violation = someone else wrote this seq. Re-read and retry.
        if ((e as { code?: string }).code === "23505" && attempt < 3) {
          const r = await this.pool.query<{ m: string }>("SELECT COALESCE(MAX(seq), 0) AS m FROM updates WHERE doc_id = $1", [md.id]);
          md.seq = Math.max(md.seq, Number(r.rows[0]!.m));
          continue;
        }
        throw e;
      }
    }
  }

  private scheduleEvict(md: ManagedDoc) {
    if (this.closed || md.discarded) return; // shutting down: everything gets flushed there, and the pool is about to end
    if (md.evictTimer) clearTimeout(md.evictTimer);
    md.evictTimer = setTimeout(async () => {
      md.evictTimer = null;
      if (md.clients > 0) return;
      await this.flush(md);
      if (md.clients > 0) return;
      if (md.hasPendingWrites) return this.scheduleEvict(md); // DB trouble: keep it in memory
      if (md.rowsSinceSnapshot > 0) await this.compact(md); // leave the doc cheap to load next time
      if (md.clients > 0) return;
      await md.activityChain;
      if (md.discarded) return;
      // Someone may have joined (or joined, edited and left again) while we were waiting.
      if (md.clients > 0 || md.evictTimer) return;
      if (md.hasPendingWrites) return this.scheduleEvict(md);
      if (md.retryTimer) clearTimeout(md.retryTimer);
      md.stopActivity?.();
      md.awareness.destroy();
      md.doc.destroy();
      this.docs.delete(md.id);
    }, this.opts.evictAfterMs);
  }

  /** Flush everything and stop timers (graceful shutdown). */
  async shutdown() {
    this.closed = true;
    if (this.compactTimer) clearInterval(this.compactTimer);
    for (const md of this.docs.values()) {
      await md.activityChain;
      md.stopActivity?.();
      md.stopActivity = null; // shutdown() may run a second time (see server.close)
      md.awareness.destroy();
      if (md.evictTimer) clearTimeout(md.evictTimer);
      if (md.retryTimer) clearTimeout(md.retryTimer);
      await this.flush(md);
    }
  }
}