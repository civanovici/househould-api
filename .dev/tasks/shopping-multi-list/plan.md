# Plan: shopping-multi-list
**Feature:** Multi-list data model
**Goal:** Replace the flat `shopping_items` table with a `shopping_lists` + `shopping_items` schema and implement list CRUD endpoints (`/shopping-lists`).
**Branch:** feature/shopping-multi-list
**Stack:** Node.js ESM, Fastify 5, better-sqlite3, Vitest

---

## Approach

The existing `shopping_items` table is dropped and recreated with the new schema inside the same `routes/shopping.js` plugin. All old single-list routes (`GET/POST /shopping`, `PATCH/DELETE /shopping/:id`, `DELETE /shopping/checked`) are removed in the first task so the test file can be fully replaced without old tests interfering. A new `shopping_lists` table is created in the same plugin, seeded with the default household list on startup. The four new `/shopping-lists` endpoints are added one at a time, each preceded by a failing test. All ID generation for lists uses `list_<slug>`; item IDs will use `item_<uuid>` (crypto.randomUUID(), built into Node 22, no extra dependency).

The key decision is to keep everything in `routes/shopping.js` rather than splitting into a separate file — the spec does not require a new file, all shopping state belongs together, and the existing plugin registration in `index.js` needs no change.

---

## Design Decisions

Implementers must follow these exactly; they are not open to reinterpretation.

1. **Single file**: All shopping logic stays in `routes/shopping.js`. No new route file is created for this task.

2. **Schema migration strategy**: The plugin's startup block uses `db.exec()` (acceptable for DDL, not for user data) to:
   - `CREATE TABLE IF NOT EXISTS shopping_lists ...`
   - `CREATE TABLE IF NOT EXISTS shopping_items ...` with the new columns
   - Seed the default list if no rows exist in `shopping_lists`
   - The old `shopping_items` table columns (`name`, `quantity`) are incompatible. The migration approach is: **drop and recreate** `shopping_items` if the old `name` column is detected. Document this in `deviations.md` is not needed — it is the specified approach in this plan. Any existing data is lost; the spec permits this ("drop and recreate — document choice").

3. **ID format**:
   - Lists: `list_<slug>` — deterministic, stable, derived at insert time
   - Items: `item_<uuid>` using `crypto.randomUUID()` — this task does not create item endpoints, but the schema must accept this format

4. **Default list seeding**: At plugin startup, after DDL, run: if `SELECT COUNT(*) FROM shopping_lists` is 0, insert the household list with `id = 'list_household'`, `slug = 'household'`, `title = 'Household'`, `visibility = 'shared'`, `is_default = 1`.

5. **`list_id` on items**: `NOT NULL`, foreign key to `shopping_lists.id`. SQLite FK enforcement must be enabled per-connection with `PRAGMA foreign_keys = ON`. Add this pragma in the plugin startup alongside the existing WAL pragma in `index.js`. The plugin itself should not set the pragma — `index.js` must add `db.pragma('foreign_keys = ON')`.

6. **Backward compatibility**: The old routes are **removed** (per spec). The old tests covering those routes are **replaced** entirely. The new test file covers only the new API surface.

7. **`visibility` constraint**: Enforced with a SQLite `CHECK(visibility IN ('shared', 'private'))` on `shopping_lists`.

8. **Slug uniqueness on conflict**: When `POST /shopping-lists` is called with a duplicate slug, the DB will throw a UNIQUE constraint error. Catch it in the handler and return `400` with `{ error: 'validation_error', message: 'A list with that slug already exists.' }`.

9. **`makeDefault` on `POST /shopping-lists`**: When `makeDefault: true`, after inserting the new list, run an UPDATE that sets `is_default = 0` on all other lists that share the same `visibility` (and same `owner_sender_id` for private lists). The new list is already inserted with `is_default = 1`.

10. **`PATCH /shopping-lists/:listId` — `isDefault: true`**: Same logic as above; clear `is_default` on all other lists matching `visibility` + `owner_sender_id`.

11. **Response field naming**: API responses use camelCase (`isDefault`, `createdAt`, `updatedAt`, `itemCounts`) even though the DB columns use snake_case. The handler maps them. This is required by the API contract.

12. **`owner` field in responses**: For `shared` lists, `owner` is `null`. For `private` lists, `owner` is `{ senderId: owner_sender_id, senderName: owner_sender_name }`.

13. **`includeChecked` query param on `GET /shopping-lists/:listId`**: Defaults to `true`. When `false`, only items with `checked = 0` are included in the `items` array.

14. **`actorId` and `visibility` filters on `GET /shopping-lists`**: For this task, `actorId` filters by `owner_sender_id` on private lists (shared lists are always included regardless of actorId). `visibility` filters to only `shared` or only `private`. `includeArchived` is accepted as a query param but ignored (no archive column exists yet).

15. **Prepared statements at module top-level**: All `db.prepare()` calls must be outside handler functions, at the top of the plugin function body, after DDL.

---

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `routes/shopping.js` | Rewrite | Remove old routes/schema; add new DDL, seed logic, and four list endpoints |
| `tests/shopping.test.js` | Rewrite | Old tests test the removed API; new tests cover the new list endpoints |
| `index.js` | Modify | Add `db.pragma('foreign_keys = ON')` after the WAL pragma |

---

## Pre-conditions

- Branch `feature/shopping-multi-list` checked out
- Task `shopping-extract-plugin` is complete: `routes/shopping.js` exports a Fastify plugin receiving `db` via `opts.db`
- `npm test` passes on the current state of the repo before any changes begin (verify this first)

---

## Implementation Tasks

---

### Task 1: Wipe old tests and replace with new test scaffold (RED)

**Goal**: Establish the new test file structure. All new describe blocks will initially have zero test assertions in them that pass, just import the new plugin. The file must reference the new DDL so the plugin can initialise correctly.

**Test first:**
- File: `tests/shopping.test.js`
- Action: Replace the entire file with a new scaffold that:
  - Imports `shoppingRoutes` from `../routes/shopping.js`
  - Defines `LISTS_DDL` and `ITEMS_DDL` constants matching the new schema (these will be used for reference only — the plugin creates its own tables, so `beforeEach` just creates an in-memory DB and registers the plugin without pre-running DDL)
  - Has a `buildApp(db)` helper that creates a Fastify instance with a test auth bypass hook and registers `shoppingRoutes`
  - Has `beforeEach` / `afterEach` that create/close an in-memory DB and build/close the app
  - Has one placeholder test: `it('plugin registers without error', async () => { await expect(app.ready()).resolves.not.toThrow() })` inside a `describe('setup', ...)` block
  - Has stub `describe` blocks for each endpoint (empty, no tests yet): `GET /shopping-lists`, `POST /shopping-lists`, `GET /shopping-lists/:listId`, `PATCH /shopping-lists/:listId`
- This test file will be RED because the plugin still has the old API and old schema

**Verify RED:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: The setup test likely passes if the plugin registers (old plugin still works with in-memory DB). The important thing is: this is the clean starting point. All subsequent tasks add tests before implementation.

**Commit:** `test: replace shopping test scaffold for multi-list API`

---

### Task 2: Remove old routes and schema; add new DDL and seed (RED then GREEN)

**Test first:**
- File: `tests/shopping.test.js`
- Add to `describe('setup', ...)`:
  - `it('creates shopping_lists table on startup', () => { const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_lists'").get(); expect(row).toBeDefined() })`
  - `it('creates shopping_items table with list_id column', () => { const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='shopping_items'").get(); expect(row).toBeDefined(); const cols = db.prepare("PRAGMA table_info(shopping_items)").all(); const names = cols.map(c => c.name); expect(names).toContain('list_id'); expect(names).toContain('text'); expect(names).not.toContain('name'); expect(names).not.toContain('quantity') })`
  - `it('seeds a default household list on first run', () => { const list = db.prepare("SELECT * FROM shopping_lists WHERE slug = 'household'").get(); expect(list).toBeDefined(); expect(list.is_default).toBe(1); expect(list.visibility).toBe('shared') })`
  - `it('does not duplicate the seed list on second plugin registration', async () => { const app2 = await buildApp(db); const rows = db.prepare("SELECT * FROM shopping_lists WHERE slug = 'household'").all(); expect(rows).toHaveLength(1); await app2.close() })`

- These tests will be RED because the old plugin has neither table

**Implement:**
- File: `routes/shopping.js`
- Replace the entire file content:
  - Remove all old schema constants (`ShoppingItem`, `NotFound`, `Deleted`)
  - Remove all old prepared statements and all five old route handlers
  - In the plugin body, before any `db.prepare()` calls, add DDL using `db.exec()`:

    ```
    CREATE TABLE IF NOT EXISTS shopping_lists (
      id                TEXT PRIMARY KEY,
      slug              TEXT UNIQUE NOT NULL,
      title             TEXT NOT NULL,
      visibility        TEXT NOT NULL CHECK(visibility IN ('shared', 'private')),
      is_default        INTEGER NOT NULL DEFAULT 0,
      owner_sender_id   TEXT,
      owner_sender_name TEXT,
      created_at        TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
    )
    ```

    ```
    CREATE TABLE IF NOT EXISTS shopping_items (
      id                   TEXT PRIMARY KEY,
      list_id              TEXT NOT NULL REFERENCES shopping_lists(id),
      text                 TEXT NOT NULL,
      checked              INTEGER NOT NULL DEFAULT 0,
      note                 TEXT,
      price                TEXT,
      checked_at           TEXT,
      added_by_sender_id   TEXT,
      added_by_sender_name TEXT,
      created_at           TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
    )
    ```

  - Handle old schema migration: after creating tables, check if the old `name` column exists on `shopping_items`. Use `db.prepare("PRAGMA table_info(shopping_items)").all()`. If any column is named `name`, drop and recreate the table:
    ```
    DROP TABLE shopping_items
    ```
    then re-run the `CREATE TABLE` DDL for `shopping_items`.

  - Seed the default list: `db.prepare("SELECT COUNT(*) as cnt FROM shopping_lists").get()` — if `cnt === 0`, run an insert prepared statement for the household list:
    - `id = 'list_household'`, `slug = 'household'`, `title = 'Household'`, `visibility = 'shared'`, `is_default = 1`

  - Leave the plugin body with just DDL + seed for now; prepared statements and routes will be added in subsequent tasks.

- File: `index.js`
- After `db.pragma('journal_mode = WAL')`, add: `db.pragma('foreign_keys = ON')`

**Verify GREEN:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: All four setup tests pass

**Commit:** `feat: replace shopping schema with shopping_lists + updated shopping_items, seed household list`

---

### Task 3: GET /shopping-lists — happy path (RED then GREEN)

**Test first:**
- File: `tests/shopping.test.js`
- Add inside `describe('GET /shopping-lists', ...)`:

  ```
  it('returns { lists: [...] } with the seeded household list', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    expect(res.statusCode).toBe(200)
    const body = JSON.parse(res.body)
    expect(body).toHaveProperty('lists')
    expect(Array.isArray(body.lists)).toBe(true)
    expect(body.lists).toHaveLength(1)
    const list = body.lists[0]
    expect(list.id).toBe('list_household')
    expect(list.slug).toBe('household')
    expect(list.title).toBe('Household')
    expect(list.visibility).toBe('shared')
    expect(list.isDefault).toBe(true)
    expect(list.owner).toBeNull()
    expect(list).toHaveProperty('itemCounts')
    expect(list.itemCounts.unchecked).toBe(0)
    expect(list.itemCounts.checked).toBe(0)
  })
  ```

  ```
  it('returns itemCounts reflecting actual item state', async () => {
    // insert items directly — requires list_id to exist
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)").run()
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)").run()
    const res = await app.inject({ method: 'GET', url: '/shopping-lists' })
    const { lists } = JSON.parse(res.body)
    expect(lists[0].itemCounts.unchecked).toBe(1)
    expect(lists[0].itemCounts.checked).toBe(1)
  })
  ```

  ```
  it('filters by visibility=shared', async () => {
    db.prepare("INSERT INTO shopping_lists (id, slug, title, visibility, is_default) VALUES ('list_p', 'private-one', 'Private One', 'private', 0)").run()
    const res = await app.inject({ method: 'GET', url: '/shopping-lists?visibility=shared' })
    const { lists } = JSON.parse(res.body)
    expect(lists.every(l => l.visibility === 'shared')).toBe(true)
  })
  ```

  ```
  it('filters by visibility=private', async () => {
    db.prepare("INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id) VALUES ('list_p', 'private-one', 'Private One', 'private', 0, 'user_1')").run()
    const res = await app.inject({ method: 'GET', url: '/shopping-lists?visibility=private' })
    const { lists } = JSON.parse(res.body)
    expect(lists.every(l => l.visibility === 'private')).toBe(true)
  })
  ```

  ```
  it('accepts includeArchived param without error (stubbed)', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists?includeArchived=true' })
    expect(res.statusCode).toBe(200)
  })
  ```

- These will be RED (route does not exist yet → 404)

**Implement:**
- File: `routes/shopping.js`
- Add to module-level prepared statements block:
  ```
  const q = {}
  q.listLists = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    ORDER BY l.is_default DESC, l.created_at ASC
  `)
  q.listListsFiltered = db.prepare(`
    SELECT
      l.*,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 0) AS unchecked_count,
      (SELECT COUNT(*) FROM shopping_items WHERE list_id = l.id AND checked = 1) AS checked_count
    FROM shopping_lists l
    WHERE l.visibility = ?
    ORDER BY l.is_default DESC, l.created_at ASC
  `)
  ```
- Add a helper function `rowToList(row)` in the module that maps a DB row to the API response shape:
  ```
  function rowToList(row) {
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      visibility: row.visibility,
      isDefault: row.is_default === 1,
      owner: row.visibility === 'private' && row.owner_sender_id
        ? { senderId: row.owner_sender_id, senderName: row.owner_sender_name ?? null }
        : null,
      itemCounts: {
        unchecked: row.unchecked_count ?? 0,
        checked: row.checked_count ?? 0,
      },
    }
  }
  ```
- Add the route:
  ```
  app.get('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'List all shopping lists',
      querystring: {
        type: 'object',
        properties: {
          actorId:         { type: 'string' },
          visibility:      { type: 'string', enum: ['shared', 'private'] },
          includeArchived: { type: 'boolean' },
        },
      },
      response: {
        200: {
          type: 'object',
          properties: {
            lists: {
              type: 'array',
              items: { /* ShoppingListSummary shape */ }
            },
          },
        },
      },
    },
  }, async (req) => {
    const { visibility } = req.query
    const rows = visibility
      ? q.listListsFiltered.all(visibility)
      : q.listLists.all()
    return { lists: rows.map(rowToList) }
  })
  ```

**Verify GREEN:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: All GET /shopping-lists tests pass

**Commit:** `feat: add GET /shopping-lists endpoint`

---

### Task 4: POST /shopping-lists — create a list (RED then GREEN)

**Test first:**
- File: `tests/shopping.test.js`
- Add inside `describe('POST /shopping-lists', ...)`:

  ```
  it('creates a list and returns 201 with the list object', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.id).toBe('list_costco')
    expect(list.slug).toBe('costco')
    expect(list.title).toBe('Costco')
    expect(list.visibility).toBe('shared')
    expect(list.isDefault).toBe(false)
    expect(list.owner).toBeNull()
    expect(list.items).toEqual([])
  })
  ```

  ```
  it('accepts an explicit slug and uses it', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco Run', slug: 'costco-run', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('costco-run')
    expect(list.id).toBe('list_costco-run')
  })
  ```

  ```
  it('derives slug from title when slug is omitted (lowercase, spaces→hyphens)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Weekly Shop', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('weekly-shop')
  })
  ```

  ```
  it('sets isDefault=true and clears other lists when makeDefault=true', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared', makeDefault: true },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.isDefault).toBe(true)
    // household list should no longer be default
    const household = db.prepare("SELECT is_default FROM shopping_lists WHERE slug='household'").get()
    expect(household.is_default).toBe(0)
  })
  ```

  ```
  it('returns 400 validation_error on duplicate slug', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Household', slug: 'household', visibility: 'shared' },
    })
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Household', slug: 'household', visibility: 'shared' },
    })
    expect(res.statusCode).toBe(400)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('validation_error')
  })
  ```

  ```
  it('returns 400 when title is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { visibility: 'shared' },
    })
    expect(res.statusCode).toBe(400)
  })
  ```

  ```
  it('returns 400 when visibility is missing', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco' },
    })
    expect(res.statusCode).toBe(400)
  })
  ```

  ```
  it('stores actor fields for private lists', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: {
        title: 'My Personal',
        visibility: 'private',
        actor: { senderId: 'user_1', senderName: 'Alice' },
      },
    })
    expect(res.statusCode).toBe(201)
    const { list } = JSON.parse(res.body)
    expect(list.visibility).toBe('private')
    expect(list.owner).toEqual({ senderId: 'user_1', senderName: 'Alice' })
  })
  ```

- These will be RED (route does not exist)

**Implement:**
- File: `routes/shopping.js`
- Add a slug derivation helper:
  ```
  function titleToSlug(title) {
    return title.trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '')
  }
  ```
- Add to prepared statements:
  ```
  q.insertList = db.prepare(`
    INSERT INTO shopping_lists (id, slug, title, visibility, is_default, owner_sender_id, owner_sender_name)
    VALUES (@id, @slug, @title, @visibility, @is_default, @owner_sender_id, @owner_sender_name)
  `)
  q.getList = db.prepare('SELECT * FROM shopping_lists WHERE id = ?')
  q.clearDefaultForVisibility = db.prepare(`
    UPDATE shopping_lists SET is_default = 0
    WHERE visibility = @visibility AND id != @id AND (@owner_sender_id IS NULL OR owner_sender_id = @owner_sender_id)
  `)
  ```
- Add the route:
  ```
  app.post('/shopping-lists', {
    schema: {
      tags: ['shopping'],
      summary: 'Create a shopping list',
      body: {
        type: 'object',
        required: ['title', 'visibility'],
        properties: {
          title:          { type: 'string', minLength: 1 },
          slug:           { type: 'string' },
          visibility:     { type: 'string', enum: ['shared', 'private'] },
          makeDefault:    { type: 'boolean' },
          actor:          { type: 'object', properties: { senderId: { type: 'string' }, senderName: { type: 'string' } } },
          idempotencyKey: { type: 'string' },
        },
      },
      response: {
        201: { type: 'object', properties: { list: { /* ShoppingList shape */ } } },
        400: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } },
      },
    },
  }, async (req, reply) => {
    const { title, visibility, makeDefault = false, actor = null, slug: explicitSlug } = req.body
    const slug = explicitSlug ?? titleToSlug(title)
    const id = `list_${slug}`
    const ownerSenderId = actor?.senderId ?? null
    const ownerSenderName = actor?.senderName ?? null
    const isDefault = makeDefault ? 1 : 0

    try {
      q.insertList.run({ id, slug, title: title.trim(), visibility, is_default: isDefault, owner_sender_id: ownerSenderId, owner_sender_name: ownerSenderName })
    } catch (err) {
      if (err.message?.includes('UNIQUE constraint failed')) {
        return reply.code(400).send({ error: 'validation_error', message: 'A list with that slug already exists.' })
      }
      throw err
    }

    if (makeDefault) {
      q.clearDefaultForVisibility.run({ visibility, id, owner_sender_id: ownerSenderId })
    }

    const row = q.getList.get(id)
    return reply.code(201).send({ list: { ...rowToList(row), items: [] } })
  })
  ```

  Note: `rowToList` includes `itemCounts`; when returning from POST, replace `itemCounts` with `items: []` by spreading and adding the `items` key. Adjust `rowToList` or create a separate `rowToListDetail` helper that also accepts an items array.

**Verify GREEN:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: All POST /shopping-lists tests pass

**Commit:** `feat: add POST /shopping-lists endpoint`

---

### Task 5: GET /shopping-lists/:listId — get single list with items (RED then GREEN)

**Test first:**
- File: `tests/shopping.test.js`
- Add inside `describe('GET /shopping-lists/:listId', ...)`:

  ```
  it('returns the household list with empty items array', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists/list_household' })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.id).toBe('list_household')
    expect(list.slug).toBe('household')
    expect(list.title).toBe('Household')
    expect(list.isDefault).toBe(true)
    expect(Array.isArray(list.items)).toBe(true)
    expect(list.items).toHaveLength(0)
  })
  ```

  ```
  it('returns items with full shape including addedBy', async () => {
    db.prepare(`INSERT INTO shopping_items
      (id, list_id, text, checked, note, price, added_by_sender_id, added_by_sender_name)
      VALUES ('item_001', 'list_household', 'milk', 0, 'full fat', null, 'user_1', 'Alice')`).run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists/list_household' })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(1)
    const item = list.items[0]
    expect(item.id).toBe('item_001')
    expect(item.text).toBe('milk')
    expect(item.checked).toBe(false)
    expect(item.note).toBe('full fat')
    expect(item.price).toBeNull()
    expect(item.addedBy).toEqual({ senderId: 'user_1', senderName: 'Alice' })
    expect(item).toHaveProperty('createdAt')
    expect(item).toHaveProperty('updatedAt')
    expect(item).toHaveProperty('checkedAt')
  })
  ```

  ```
  it('excludes checked items when includeChecked=false', async () => {
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)").run()
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)").run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists/list_household?includeChecked=false' })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(1)
    expect(list.items[0].text).toBe('milk')
  })
  ```

  ```
  it('includes checked items when includeChecked=true (default)', async () => {
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_a', 'list_household', 'milk', 0)").run()
    db.prepare("INSERT INTO shopping_items (id, list_id, text, checked) VALUES ('item_b', 'list_household', 'eggs', 1)").run()

    const res = await app.inject({ method: 'GET', url: '/shopping-lists/list_household' })
    const { list } = JSON.parse(res.body)
    expect(list.items).toHaveLength(2)
  })
  ```

  ```
  it('returns 404 with error=list_not_found for unknown listId', async () => {
    const res = await app.inject({ method: 'GET', url: '/shopping-lists/list_nope' })
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
  })
  ```

- These will be RED (route does not exist)

**Implement:**
- File: `routes/shopping.js`
- Add to prepared statements:
  ```
  q.getListItems = db.prepare(`
    SELECT * FROM shopping_items WHERE list_id = ? ORDER BY checked ASC, created_at DESC
  `)
  q.getListItemsUnchecked = db.prepare(`
    SELECT * FROM shopping_items WHERE list_id = ? AND checked = 0 ORDER BY created_at DESC
  `)
  ```
- Add a helper `rowToItem(row)`:
  ```
  function rowToItem(row) {
    return {
      id: row.id,
      text: row.text,
      checked: row.checked === 1,
      note: row.note ?? null,
      price: row.price ?? null,
      checkedAt: row.checked_at ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      addedBy: row.added_by_sender_id
        ? { senderId: row.added_by_sender_id, senderName: row.added_by_sender_name ?? null }
        : null,
    }
  }
  ```
- Add the route:
  ```
  app.get('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Get a shopping list with its items',
      params: { type: 'object', properties: { listId: { type: 'string' } } },
      querystring: { type: 'object', properties: { includeChecked: { type: 'boolean', default: true } } },
      response: {
        200: { type: 'object', properties: { list: { /* ShoppingListDetail shape */ } } },
        404: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } },
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const { includeChecked = true } = req.query
    const row = q.getList.get(listId)
    if (!row) return reply.code(404).send({ error: 'list_not_found', message: 'No matching shopping list was found.' })
    const itemRows = includeChecked
      ? q.getListItems.all(listId)
      : q.getListItemsUnchecked.all(listId)
    const listMeta = rowToList(row)
    delete listMeta.itemCounts
    return { list: { ...listMeta, items: itemRows.map(rowToItem) } }
  })
  ```

**Verify GREEN:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: All GET /shopping-lists/:listId tests pass

**Commit:** `feat: add GET /shopping-lists/:listId endpoint`

---

### Task 6: PATCH /shopping-lists/:listId — update list metadata (RED then GREEN)

**Test first:**
- File: `tests/shopping.test.js`
- Add inside `describe('PATCH /shopping-lists/:listId', ...)`:

  ```
  it('updates title only', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Our House' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.title).toBe('Our House')
    expect(list.slug).toBe('household')  // unchanged
  })
  ```

  ```
  it('updates slug only and response reflects new slug', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { slug: 'home' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.slug).toBe('home')
    expect(list.title).toBe('Household')  // unchanged
  })
  ```

  ```
  it('sets isDefault=true and clears isDefault on other lists of same visibility', async () => {
    // create second shared list
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_costco',
      payload: { isDefault: true },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list.isDefault).toBe(true)
    const household = db.prepare("SELECT is_default FROM shopping_lists WHERE id='list_household'").get()
    expect(household.is_default).toBe(0)
  })
  ```

  ```
  it('returns the updated list without an items array', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { title: 'Renamed' },
    })
    expect(res.statusCode).toBe(200)
    const { list } = JSON.parse(res.body)
    expect(list).toHaveProperty('id')
    expect(list).toHaveProperty('slug')
    expect(list).toHaveProperty('title')
    expect(list).toHaveProperty('visibility')
    expect(list).toHaveProperty('isDefault')
    expect(list).not.toHaveProperty('items')
  })
  ```

  ```
  it('returns 404 with error=list_not_found for unknown listId', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_nope',
      payload: { title: 'Ghost' },
    })
    expect(res.statusCode).toBe(404)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('list_not_found')
  })
  ```

  ```
  it('returns 400 on slug conflict with existing list', async () => {
    await app.inject({
      method: 'POST',
      url: '/shopping-lists',
      payload: { title: 'Costco', visibility: 'shared' },
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/shopping-lists/list_household',
      payload: { slug: 'costco' },
    })
    expect(res.statusCode).toBe(400)
    const body = JSON.parse(res.body)
    expect(body.error).toBe('validation_error')
  })
  ```

- These will be RED (route does not exist)

**Implement:**
- File: `routes/shopping.js`
- Add to prepared statements:
  ```
  q.updateList = db.prepare(`
    UPDATE shopping_lists
    SET title      = COALESCE(@title, title),
        slug       = COALESCE(@slug, slug),
        is_default = COALESCE(@is_default, is_default),
        updated_at = datetime('now')
    WHERE id = @id
  `)
  ```
- Add the route:
  ```
  app.patch('/shopping-lists/:listId', {
    schema: {
      tags: ['shopping'],
      summary: 'Update list metadata',
      params: { type: 'object', properties: { listId: { type: 'string' } } },
      body: {
        type: 'object',
        properties: {
          title:     { type: 'string', minLength: 1 },
          slug:      { type: 'string', minLength: 1 },
          isDefault: { type: 'boolean' },
          actor:     { type: 'object' },
        },
      },
      response: {
        200: { type: 'object', properties: { list: { /* ShoppingListMeta shape */ } } },
        404: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } },
        400: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } } },
      },
    },
  }, async (req, reply) => {
    const { listId } = req.params
    const existing = q.getList.get(listId)
    if (!existing) return reply.code(404).send({ error: 'list_not_found', message: 'No matching shopping list was found.' })

    const { title = null, slug = null, isDefault = null } = req.body
    const isDefaultVal = isDefault === null ? null : (isDefault ? 1 : 0)

    try {
      q.updateList.run({ id: listId, title, slug, is_default: isDefaultVal })
    } catch (err) {
      if (err.message?.includes('UNIQUE constraint failed')) {
        return reply.code(400).send({ error: 'validation_error', message: 'A list with that slug already exists.' })
      }
      throw err
    }

    if (isDefault === true) {
      // re-fetch to get current visibility
      const updated = q.getList.get(listId)
      q.clearDefaultForVisibility.run({ visibility: updated.visibility, id: listId, owner_sender_id: updated.owner_sender_id })
    }

    const row = q.getList.get(listId)
    return { list: rowToList(row) }
  })
  ```

**Verify GREEN:**
- Run: `npx vitest run tests/shopping.test.js`
- Expected: All PATCH /shopping-lists/:listId tests pass

**Commit:** `feat: add PATCH /shopping-lists/:listId endpoint`

---

### Task 7: Full suite verification and index.js registration check

**Action (no new tests required):**
- Verify the full test suite passes: `npm test`
- Verify `index.js` has `db.pragma('foreign_keys = ON')` (added in Task 2)
- Verify there are no references to the old routes (`GET /shopping`, `POST /shopping`, `PATCH /shopping/:id`, `DELETE /shopping/:id`, `DELETE /shopping/checked`) in `routes/shopping.js`
- Verify all `db.prepare()` calls are at module top-level (inside the plugin function body but outside any route handler)

**Expected:** All tests pass, no lint or startup errors

**Commit:** `chore: verify multi-list implementation complete, all tests green`

---

## Interfaces and Contracts

### `rowToList(row)` — maps a DB shopping_lists row to API list summary shape

Input: a better-sqlite3 row object from `shopping_lists`, augmented with `unchecked_count` and `checked_count` integers.

Output:
```js
{
  id: string,            // 'list_household'
  slug: string,          // 'household'
  title: string,         // 'Household'
  visibility: string,    // 'shared' | 'private'
  isDefault: boolean,    // true | false (from is_default integer)
  owner: null | { senderId: string, senderName: string | null },
  itemCounts: { unchecked: number, checked: number },
}
```

### `rowToItem(row)` — maps a DB shopping_items row to API item shape

Input: a better-sqlite3 row object from `shopping_items`.

Output:
```js
{
  id: string,
  text: string,
  checked: boolean,      // from integer 0/1
  note: string | null,
  price: string | null,
  checkedAt: string | null,
  createdAt: string,
  updatedAt: string,
  addedBy: null | { senderId: string, senderName: string | null },
}
```

### `titleToSlug(title)` — derives a URL-safe slug from a list title

```
titleToSlug('Weekly Shop')   // → 'weekly-shop'
titleToSlug('Costco Run 2')  // → 'costco-run-2'
titleToSlug('  Trailing  ')  // → 'trailing'
```

Rule: `trim` → `toLowerCase` → replace whitespace runs with `-` → remove characters not matching `[a-z0-9-]`.

### Plugin default export signature (unchanged)

```js
export default async function shopping(app, opts) { ... }
```

`opts.db` is a better-sqlite3 Database instance. The plugin runs all DDL, seeding, and route registration in-body.

### Error response shapes (must match these exactly for downstream tasks)

```js
// 404
{ error: 'list_not_found', message: 'No matching shopping list was found.' }

// 400 slug conflict
{ error: 'validation_error', message: 'A list with that slug already exists.' }
```

---

## Post-conditions

- `shopping_lists` table exists with all columns and constraints specified in the spec
- `shopping_items` table exists with updated columns (no `name`, no `quantity`; has `text`, `list_id`, `note`, `price`, `checked_at`, `added_by_sender_id`, `added_by_sender_name`)
- Default household list (`slug='household'`, `is_default=1`) is seeded on first run
- Four endpoints exist: `GET /shopping-lists`, `POST /shopping-lists`, `GET /shopping-lists/:listId`, `PATCH /shopping-lists/:listId`
- Old five routes are removed
- All tests in `tests/shopping.test.js` pass
- `npm test` passes (full suite)
- All prepared statements are at module top-level
- All list endpoints return `404 { error: 'list_not_found' }` for unknown IDs
- All list endpoints have Fastify schemas

---

## Notes for Implementer

- **Old `db.exec()` in plugin**: The existing `routes/shopping.js` already uses `db.exec()` for DDL in the plugin body. This is acceptable for DDL (schema creation) per the CLAUDE.md note: "never `db.exec()` for user data". DDL is not user data.

- **Migration detection**: Use `db.prepare("PRAGMA table_info(shopping_items)").all()` which is safe and returns an array of column descriptors. Check `.some(col => col.name === 'name')`. If true, run `db.exec('DROP TABLE shopping_items')` then re-run the CREATE TABLE.

- **SQLite FK enforcement in tests**: The test `beforeEach` creates an in-memory DB and registers the plugin. The plugin does not set `PRAGMA foreign_keys`. The `index.js` does set it. Tests that directly insert items with `db.prepare(...).run()` may bypass FK checks in the test env unless the test's `beforeEach` also sets the pragma. Add `db.pragma('foreign_keys = ON')` in the test `beforeEach` after creating the DB, before registering the plugin.

- **`rowToList` vs list detail response**: `GET /shopping-lists` returns `itemCounts` (no `items`). `GET /shopping-lists/:listId` and `POST /shopping-lists` return `items` (no `itemCounts`). `PATCH /shopping-lists/:listId` returns neither `items` nor `itemCounts` — just the list metadata fields. Use `rowToList` as the base and either spread-and-delete or build a variant to avoid confusion.

- **`clearDefaultForVisibility` prepared statement**: The `@owner_sender_id IS NULL` branch in the WHERE clause handles shared lists (where `owner_sender_id` is NULL in the DB). SQLite treats `NULL = NULL` as false, so the `owner_sender_id` match must use `IS` rather than `=` for NULL values. The prepared statement using `(@owner_sender_id IS NULL OR owner_sender_id = @owner_sender_id)` works correctly: for shared lists, `@owner_sender_id` is `null`, so the `IS NULL` branch is true and all other shared lists have their `is_default` cleared.

- **Do not create `routes/shopping-lists.js`**: Keep everything in `routes/shopping.js`. The planner considered splitting but rejected it — `index.js` would need changes and the CLAUDE.md instructs "Each domain lives in its own file"; shopping lists are the same domain as shopping items.

- **`idempotencyKey`**: Accept it in POST body (store nothing, just accept). No deduplication logic is in scope.
