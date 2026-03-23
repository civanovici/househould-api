# Plan: shopping-extract-plugin
**Feature:** Shopping list plugin extraction
**Goal:** Move all shopping-related code out of index.js into routes/shopping.js as a Fastify plugin, leaving index.js as a pure entry-point.
**Branch:** feature/shopping-extract-plugin
**Stack:** Node.js ESM, Fastify 5, better-sqlite3, Vitest

## Task Summary

`index.js` currently contains all shopping route handlers, prepared statements, and schema objects intermixed with server bootstrap code. This task extracts that code into `routes/shopping.js` as a proper Fastify plugin that receives `db` via plugin options (`opts.db`). `index.js` is then reduced to DB init, auth hook, swagger registration, and a single `app.register()` call. No existing API behaviour changes — same routes, same responses, same status codes. Vitest is not yet installed and must be added as part of this work.

## Pre-conditions

- Working directory: `/home/orin/.openclaw/household-api`
- `index.js` exists and contains all shopping code
- `routes/` directory does NOT exist yet
- `tests/` directory does NOT exist yet
- `vitest` is NOT in `package.json` — `npm test` currently exits with error code 1
- `HOUSEHOLD_TOKEN_MIRA` and `HOUSEHOLD_TOKEN_ORI` env vars are required by index.js at startup — have them set before any smoke-test involving server start
- Node 22, npm available

---

## Step-by-Step Tasks

---

### Task 1: Install Vitest and configure npm test

**What to do:**

1. Install `vitest` as a dev dependency.
2. Update the `"test"` script in `package.json` to run `vitest run`.

**Files affected:**
- `package.json`

**Commands:**
```bash
cd /home/orin/.openclaw/household-api
npm install --save-dev vitest
```

Then edit `package.json` `"scripts"."test"` to:
```
"test": "vitest run"
```

**Verify:**
```bash
npm test
```

**Expected outcome:** Vitest runs and exits with "No test files found" or similar — exit code 0 (or a clean "no tests" warning). It must NOT say "no test specified" any more.

**Commit:** `chore: add vitest and configure npm test`

---

### Task 2: Create the routes/ directory and write a failing test file

**What to do:**

Create `tests/shopping.test.js` with the full test suite for all five shopping routes. At this point `routes/shopping.js` does not exist, so every test must fail with "Cannot find module '../routes/shopping.js'".

The test file must follow the exact setup pattern from the test-writer agent:

- `beforeEach`: open a `new Database(':memory:')`, run the `CREATE TABLE IF NOT EXISTS shopping_items` DDL, create a `Fastify()` instance, add an `onRequest` hook that sets `req.agent = 'test-agent'` (bypassing real auth), then `app.register(shoppingRoutes, { db })` and `app.ready()`.
- `afterEach`: `app.close()` and `db.close()`.

**Describe blocks and test names to include** (these are the contracts the implementation must satisfy):

```
describe('GET /shopping')
  it('returns empty array when no items exist')
  it('returns all items as an array')
  it('returns items ordered unchecked first, newest first within each group')

describe('POST /shopping')
  it('adds an item and returns 201 with the created item')
  it('trims whitespace from name')
  it('stores quantity as null when omitted')
  it('rejects missing name with 400')
  it('rejects empty string name with 400')

describe('PATCH /shopping/:id')
  it('updates only the provided fields, leaving others unchanged')
  it('marks item as checked when checked: true')
  it('marks item as unchecked when checked: false')
  it('returns 404 for non-existent id')

describe('DELETE /shopping/:id')
  it('deletes the item and returns 204')
  it('returns 404 for non-existent id')

describe('DELETE /shopping/checked')
  it('deletes all checked items and returns count')
  it('returns deleted: 0 when no checked items exist')
```

**Files affected:**
- `tests/shopping.test.js` (new file — create `tests/` directory first)

**Verify:**
```bash
npm test
```

**Expected outcome:** All tests fail with `Cannot find module '../routes/shopping.js'`. This is the RED state. Do not proceed until all tests fail for this reason.

**Commit:** `test: add RED shopping route tests for plugin extraction`

---

### Task 3: Create routes/shopping.js as an empty plugin skeleton

**What to do:**

Create `routes/` directory and `routes/shopping.js` with only the default export function signature — no routes, no prepared statements, no schemas yet. This skeleton makes the import resolve so tests fail with "route not found" (404) rather than "module not found".

The file must start with:
```js
export default async function shopping(app, opts) {
  // implementation will go here
}
```

No other content yet.

**Files affected:**
- `routes/shopping.js` (new file)

**Verify:**
```bash
npm test
```

**Expected outcome:** Tests no longer fail with "Cannot find module". They now fail because routes return 404 (route not registered yet) or assertion failures. Import error is gone. This confirms the module contract is wired correctly.

**Commit:** `feat: scaffold empty routes/shopping.js plugin`

---

### Task 4: Add the ShoppingItem, NotFound, and Deleted schema objects to routes/shopping.js

**What to do:**

Inside `routes/shopping.js`, above the plugin function body (as module-level constants), define the three schema objects copied verbatim from `index.js`:

- `ShoppingItem` — the full object schema with id, name, quantity, checked, created_at, updated_at properties
- `NotFound` — `{ type: 'object', properties: { error: { type: 'string' } } }`
- `Deleted` — `{ type: 'object', properties: { deleted: { type: 'integer' } } }`

These are plain JS objects — no exports needed for them, they are used only within this file.

**Files affected:**
- `routes/shopping.js`

**Verify:**
```bash
npm test
```

**Expected outcome:** Tests still fail (routes not registered yet), but the file parses without error. No change in failure mode — this is a safe intermediate step.

No commit needed for this step — it will be bundled with the next step.

---

### Task 5: Add the CREATE TABLE DDL execution inside the plugin

**What to do:**

Inside the `shopping` plugin function body (at the top, before any route registration), add:

```js
opts.db.exec(`
  CREATE TABLE IF NOT EXISTS shopping_items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT    NOT NULL,
    quantity   TEXT,
    checked    INTEGER NOT NULL DEFAULT 0,
    created_at TEXT    NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`)
```

This means the plugin owns its own schema setup. `index.js` will have its copy removed in Task 8.

**Decision note:** The DDL moves INTO the plugin (not stays in index.js) because the plugin is the owner of the `shopping_items` table. Record this in `deviations.md` if the spec's "document the decision" clause applies — the spec says to document if it stays in index.js, but moving it into the plugin is the architecturally cleaner approach and requires no deviation note.

**Files affected:**
- `routes/shopping.js`

**Verify:**
```bash
npm test
```

**Expected outcome:** Tests still fail — routes still not registered. No regressions.

No commit yet — bundle with the prepared statements step.

---

### Task 6: Add all prepared statements to routes/shopping.js at module top-level

**What to do:**

The prepared statements cannot be defined at module top-level in the traditional sense because they require a `db` instance, which is only available inside the plugin function. Per CLAUDE.md: "DB prepared statements are defined at module top-level, not inside handlers." The correct interpretation for a plugin is: define them once inside the plugin body (before route registration), not inside individual route handlers.

Inside the `shopping` plugin function body, after the `db.exec(DDL)` call, define the query object:

```js
const db = opts.db
const q = {
  list:   db.prepare('SELECT * FROM shopping_items ORDER BY checked ASC, created_at DESC'),
  get:    db.prepare('SELECT * FROM shopping_items WHERE id = ?'),
  insert: db.prepare('INSERT INTO shopping_items (name, quantity) VALUES (@name, @quantity)'),
  update: db.prepare(`
    UPDATE shopping_items
    SET name = COALESCE(@name, name),
        quantity = COALESCE(@quantity, quantity),
        checked = COALESCE(@checked, checked),
        updated_at = datetime('now')
    WHERE id = @id
  `),
  delete: db.prepare('DELETE FROM shopping_items WHERE id = ?'),
  clear:  db.prepare('DELETE FROM shopping_items WHERE checked = 1'),
}
```

Copy these SQL strings exactly from `index.js` — no changes to the queries.

**Files affected:**
- `routes/shopping.js`

**Verify:**
```bash
npm test
```

**Expected outcome:** Tests still fail — routes still not registered. File must parse without error.

No commit yet.

---

### Task 7: Register all five shopping routes inside the plugin

**What to do:**

After the `q` definition inside the plugin function, register all five routes by copying the handler code verbatim from `index.js`. The routes are:

1. `app.get('/shopping', { schema: { tags: ['shopping'], ... } }, handler)`
2. `app.post('/shopping', { schema: { ... } }, handler)`
3. `app.patch('/shopping/:id', { schema: { ... } }, handler)`
4. `app.delete('/shopping/:id', { schema: { ... } }, handler)`
5. `app.delete('/shopping/checked', { schema: { ... } }, handler)`

Copy all schema objects and handler bodies exactly as they appear in `index.js` lines 136–235. Do not alter any logic, status codes, field names, or SQL calls. Reference the `ShoppingItem`, `NotFound`, and `Deleted` constants defined at module top-level in this file.

**Important ordering note:** Fastify registers routes in declaration order. `DELETE /shopping/checked` must be registered BEFORE `DELETE /shopping/:id` so the literal path `checked` is matched before the `:id` parameter. This matches the current order in `index.js` (lines 225 before 204 is actually WRONG — check: in index.js, `DELETE /shopping/:id` is at line 204 and `DELETE /shopping/checked` is at line 225). In `index.js` the parametric route is declared first. Fastify 5 resolves this correctly regardless of declaration order because static segments always beat parameters. Copy the same order as index.js to avoid any divergence.

**Files affected:**
- `routes/shopping.js`

**Verify:**
```bash
npm test
```

**Expected outcome:** All tests pass (GREEN). Verify the full suite passes before committing.

**Commit:** `feat: extract shopping routes into routes/shopping.js plugin`

---

### Task 8: Update index.js to remove shopping code and register the plugin

**What to do:**

Edit `index.js` to:

1. Add an import at the top:
   ```js
   import shopping from './routes/shopping.js'
   ```

2. Remove the `db.exec(CREATE TABLE ...)` block (lines 27–36 in current index.js). The plugin now owns this.

3. Remove the entire `const q = { ... }` block (lines 38–52).

4. Remove the `ShoppingItem`, `NotFound`, `Deleted` constant definitions (lines 56–69).

5. Remove the five shopping route handlers: `app.get('/shopping', ...)`, `app.post('/shopping', ...)`, `app.patch('/shopping/:id', ...)`, `app.delete('/shopping/:id', ...)`, `app.delete('/shopping/checked', ...)` (lines 136–235).

6. After the `app.register(swaggerUi, ...)` call and before the `app.addHook('onRequest', ...)` call, add:
   ```js
   await app.register(shopping, { db })
   ```

Keep untouched: the `Database` import, `db` init, `db.pragma('journal_mode = WAL')`, `app.get('/health', ...)`, swagger registration, auth hook, and the listen call.

**Files affected:**
- `index.js`

**Verify:**
```bash
npm test
```

**Expected outcome:** All tests still pass. index.js no longer contains any shopping-specific code.

**Commit:** `refactor: wire shopping plugin into index.js, remove inline shopping code`

---

### Task 9: Smoke-test the running server

**What to do:**

Start the server and manually verify the shopping endpoint responds:

```bash
cd /home/orin/.openclaw/household-api
HOUSEHOLD_TOKEN_MIRA=test-mira HOUSEHOLD_TOKEN_ORI=test-ori PORT=8401 node index.js &
sleep 1
curl -s -H "Authorization: Bearer test-mira" http://127.0.0.1:8401/shopping
kill %1
```

**Files affected:** none

**Expected outcome:** Response is a JSON array (`[]` if DB is empty or contains items). HTTP 200. Server starts without errors in the log.

**Commit:** none (this is verification only)

---

## Post-conditions

When this task is complete, all of the following must be true:

- `routes/shopping.js` exists and exports `default async function shopping(app, opts)`
- `routes/shopping.js` receives `db` only via `opts.db` — no `import Database` in that file
- All five routes (`GET /shopping`, `POST /shopping`, `PATCH /shopping/:id`, `DELETE /shopping/:id`, `DELETE /shopping/checked`) are in `routes/shopping.js`
- All prepared statements are defined inside the plugin function body, before any route handlers
- `ShoppingItem`, `NotFound`, `Deleted` schema constants are defined at module top-level in `routes/shopping.js`
- `index.js` contains no shopping route handlers, no `ShoppingItem`/`NotFound`/`Deleted` definitions, no shopping prepared statements, and no shopping DDL
- `index.js` registers the plugin via `await app.register(shopping, { db })`
- `vitest` is in `devDependencies` in `package.json`
- `npm test` runs `vitest run` and all tests pass
- `GET /shopping` on a live server returns `200` with a JSON array

## Interfaces and Contracts

The plugin signature the implementer MUST use (tests depend on this):

```js
export default async function shopping(app, opts) {
  const db = opts.db
  // ...
}
```

The test setup registers the plugin as:
```js
await app.register(shoppingRoutes, { db })
```

`db` is a `better-sqlite3` Database instance opened on `:memory:`. The plugin must not open its own database connection.

## Notes for Implementer

- The `routes/` directory does not exist yet — create it before creating `routes/shopping.js`.
- The `tests/` directory does not exist yet — create it before creating `tests/shopping.test.js`.
- Vitest must be installed before the test file can run at all — do Task 1 first.
- Copy SQL strings exactly from index.js. Do not paraphrase or reformat SQL.
- The `DELETE /shopping/checked` route uses a literal path segment. Fastify 5 correctly prioritises static segments over parametric ones regardless of registration order, but keep the same declaration order as index.js to minimise diff surface.
- The auth hook in `index.js` uses `req.url.startsWith('/docs')` — do not move the auth hook into the plugin; it belongs in index.js. Tests bypass auth with a simple `req.agent = 'test-agent'` assignment hook.
- The Swagger tag declaration `{ name: 'shopping', description: 'Shared shopping list' }` stays in index.js inside the swagger registration block — do not move it.
- Do not add `encapsulateComponents` or `fastify-plugin` wrapping — the routes should be registered under the app's root scope so the auth hook applies.
- `package.json` `"type": "module"` is already set — ESM is in effect. Use `export default`, not `module.exports`.
