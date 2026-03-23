# Task: shopping-extract-plugin
**Feature:** Shopping list plugin extraction
**Goal:** Move all shopping-related code out of index.js into routes/shopping.js as a Fastify plugin, leaving index.js as a pure entry-point.
**Branch:** feature/shopping-extract-plugin

## Context

`index.js` currently contains all route handlers, DB schema creation, prepared statements, and Fastify schema objects for the shopping list inline with server bootstrap code. The CLAUDE.md architecture mandates that each domain lives in its own file under `routes/` and that `index.js` only handles DB init, auth hook, swagger registration, and `app.register()` calls. This task satisfies that constraint and unblocks all subsequent shopping tasks, which will extend `routes/shopping.js`.

## Acceptance Criteria

- [ ] `routes/shopping.js` exists and exports a default async Fastify plugin function (named export `default`, compatible with `app.register()`)
- [ ] The plugin receives `db` as a Fastify plugin option and does not import Database directly
- [ ] All five existing routes are present in `routes/shopping.js` with identical behaviour: `GET /shopping`, `POST /shopping`, `PATCH /shopping/:id`, `DELETE /shopping/:id`, `DELETE /shopping/checked`
- [ ] All prepared statements are defined at module top-level (not inside handlers), consistent with CLAUDE.md
- [ ] All Fastify route schemas (`ShoppingItem`, `NotFound`, `Deleted`) are defined inside `routes/shopping.js`
- [ ] `index.js` registers the plugin via `app.register(shopping, { db })` and contains no shopping route handlers or shopping prepared statements
- [ ] The `shopping_items` table `CREATE TABLE IF NOT EXISTS` DDL is executed inside the plugin (or in index.js before registration — document the decision in `deviations.md` if moved)
- [ ] All existing tests pass (or no tests existed — noted in test-results.md)
- [ ] Server starts and `GET /shopping` returns `200` with an array

## Scope

**In scope:**
- Moving existing code verbatim (no behaviour changes)
- Wiring the plugin into index.js
- Ensuring the Fastify swagger tag `shopping` is preserved

**Out of scope:**
- Any new endpoints
- DB schema changes
- Multi-list support (that is task shopping-multi-list)

## Dependencies

- Depends on: none
- Blocks: shopping-multi-list, shopping-list-management, shopping-item-actions, shopping-capabilities

## Notes

- Use ESM (`export default async function shopping(app, opts) { ... }`)
- `db` must be passed as an option, not re-opened inside the plugin, to keep a single DB connection in WAL mode
- The Swagger tag declaration (`{ name: 'shopping', description: '...' }`) lives in index.js and does not need to move
