import type { Pool } from "pg";

/** Kinds that a bulk action can flood. Cell edits are left alone: a quick run of real edits is not a flood. */
const KINDS = "('row_add', 'row_delete', 'row_restore', 'row_move')";

export interface TidyResult {
  /** Groups (same table, person, kind and minute with more than 5 entries) that will be / were folded. */
  groups: number;
  /** Entries removed (the first entry of each group stays and gets the total as its count). */
  removed: number;
}

const GROUPS = `
  SELECT doc_id, user_id, kind, date_trunc('minute', created_at) AS minute,
         sum(COALESCE((payload->>'count')::int, 1))::int AS total, count(*)::int AS entries, min(id) AS keep
    FROM activity
   WHERE kind IN ${KINDS}
   GROUP BY doc_id, user_id, kind, date_trunc('minute', created_at)
  HAVING count(*) > 5`;

/**
 * Older versions logged one entry per row for a bulk insert (10,000 clicks of "added a row"). Fold each such
 * burst into one entry with a count. Idempotent. With apply = false it only reports what it would do.
 */
export async function tidyActivityFloods(pool: Pool, apply: boolean): Promise<TidyResult> {
  const found = await pool.query<{ entries: number }>(`SELECT entries FROM (${GROUPS}) g`);
  const result: TidyResult = { groups: found.rows.length, removed: found.rows.reduce((n, g) => n + g.entries - 1, 0) };
  if (!apply || result.groups === 0) return result;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`
      WITH g AS (${GROUPS})
      UPDATE activity a SET payload = jsonb_build_object('count', g.total) FROM g WHERE a.id = g.keep`);
    await client.query(`
      WITH g AS (${GROUPS})
      DELETE FROM activity a USING g
       WHERE a.kind = g.kind AND a.doc_id = g.doc_id AND a.user_id IS NOT DISTINCT FROM g.user_id
         AND date_trunc('minute', a.created_at) = g.minute AND a.id <> g.keep`);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  return result;
}
