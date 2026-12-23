/**
 * Fold old "added a row" floods in the activity feed into single entries with a count.
 *   npm run tidy:activity -w apps/server               (only reports what it would do)
 *   npm run tidy:activity -w apps/server -- --apply    (does it)
 * Only row_add / row_delete / row_restore / row_move bursts of more than 5 entries in the same minute are touched.
 */
import "dotenv/config";
import { loadConfig } from "../src/config";
import { createPool } from "../src/db/pool";
import { tidyActivityFloods } from "../src/db/tidyActivity";

(async () => {
  const apply = process.argv.includes("--apply");
  const pool = createPool(loadConfig().DATABASE_URL);
  const r = await tidyActivityFloods(pool, apply);
  if (r.groups === 0) console.log("Nothing to tidy: no bursts of more than 5 similar entries in one minute.");
  else console.log(`${apply ? "Folded" : "Would fold"} ${r.groups} burst(s), ${apply ? "removing" : "removing"} ${r.removed} entries.${apply ? "" : "  Run again with --apply to do it."}`);
  await pool.end();
})().catch((e) => { console.error(e.message); process.exit(1); });
