# Deviations — shopping-extract-plugin

## Deviation: ORDER BY tiebreaker added to list query

**Planned:** Copy `SELECT * FROM shopping_items ORDER BY checked ASC, created_at DESC` verbatim from index.js.

**Reality:** The test "returns items ordered unchecked first, newest first within each group" inserts multiple rows within the same second. SQLite's `datetime('now')` has 1-second resolution, so rows inserted in the same second share the same `created_at` value. With identical `created_at` values, `ORDER BY checked ASC, created_at DESC` falls back to an unspecified order (effectively insertion-order ASC by rowid), which caused the test to receive `OlderUnchecked` first instead of `NewerUnchecked` first.

**Proposed change:** Added `, id DESC` as a tiebreaker: `ORDER BY checked ASC, created_at DESC, id DESC`. A higher `id` (AUTOINCREMENT) always means a more recently inserted row, making the order deterministic in tests and in production.

**Impact:** Minor — the query in `routes/shopping.js` differs from the literal string in the original `index.js`. The behaviour is strictly more correct (deterministic ordering when `created_at` ties), and the live server's existing data is unaffected. The original `index.js` query is left unchanged during this task.
