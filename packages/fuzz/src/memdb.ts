/** Just enough of `pg.Pool` for DocManager and the socket handlers, so protocol fuzzing needs no database. */
import type { Pool } from "pg";

export class MemDb {
  updates: { seq: number; update: Buffer }[] = [];
  snapshots: { state: Buffer; up_to_seq: number }[] = [];
  /** While true every write of an update fails (database unreachable). */
  failWrites = false;
  compactions = 0;
  private activityId = 0;

  /** A handle for one server process. After kill() its queries never return, like a process that died. */
  handle(): { pool: Pool; kill: () => void } {
    let dead = false;
    const query = (sql: string, args: unknown[] = []) =>
      dead ? new Promise<never>(() => {}) : Promise.resolve().then(() => this.run(sql, args));
    const pool = { query, connect: async () => ({ query, release: () => {} }) } as unknown as Pool;
    return { pool, kill: () => { dead = true; } };
  }

  private run(sql: string, a: unknown[]): { rows: unknown[] } {
    const rows = (r: unknown[] = []) => ({ rows: r });
    if (sql.includes("JOIN users")) return rows([{ role: "owner", name: "Fuzz" }]);
    if (sql.startsWith("SELECT state, up_to_seq")) {
      const s = this.snapshots.at(-1);
      return rows(s ? [s] : []);
    }
    if (sql.startsWith("SELECT seq, update")) return rows(this.updates.filter((u) => u.seq > (a[1] as number)));
    if (sql.startsWith("INSERT INTO updates")) {
      if (this.failWrites) throw new Error("simulated database outage");
      if (this.updates.some((u) => u.seq === a[1])) throw Object.assign(new Error("duplicate seq"), { code: "23505" });
      this.updates.push({ seq: a[1] as number, update: a[2] as Buffer });
      return rows();
    }
    if (sql.startsWith("SELECT COALESCE(MAX(seq)")) return rows([{ m: this.updates.at(-1)?.seq ?? 0 }]);
    if (sql.startsWith("INSERT INTO snapshots")) {
      this.compactions++;
      this.snapshots.push({ state: a[1] as Buffer, up_to_seq: a[2] as number });
      return rows();
    }
    if (sql.startsWith("DELETE FROM updates")) { this.updates = this.updates.filter((u) => u.seq > (a[1] as number)); return rows(); }
    if (sql.startsWith("DELETE FROM snapshots")) { this.snapshots = this.snapshots.filter((s) => s.up_to_seq >= (a[1] as number)); return rows(); }
    if (/^(BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory|UPDATE activity)/.test(sql)) return rows();
    if (sql.startsWith("INSERT INTO activity")) return rows([{ id: String(++this.activityId) }]);
    throw new Error(`MemDb does not know this query: ${sql.slice(0, 60)}`);
  }
}
