# Plan: shopping-list-management
**Feature:** List resolution and promotion
**Goal:** Add `POST /shopping-lists/resolve` and `POST /shopping-lists/:listId/promote` so the backend can resolve target lists for chat commands and promote private lists to shared.
**Architecture approach:** Extend the existing `routes/shopping.js` plugin with two new top-level prepared-statement groups: one for list resolution lookups and one for promotion updates. Keep resolution deterministic in SQL plus small JS selection logic, register `/shopping-lists/resolve` before `/:listId`, and reuse the existing list row-mapping helpers so the new endpoints stay aligned with current list CRUD responses.
**Tech stack:** Node.js ESM, Fastify 5, better-sqlite3, Vitest
**Feature branch name:** `feature/shopping-list-management`
**Task artifacts path:** `.dev/tasks/shopping-list-management/`

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `tests/shopping.test.js` | Modify | Add RED coverage for resolve and promote routes |
| `routes/shopping.js` | Modify | Add route schemas, prepared statements, resolution logic, and promotion logic |

## Design Notes

- `POST /shopping-lists/resolve` must be declared before `GET/PATCH /shopping-lists/:listId` so Fastify does not bind `resolve` as a `listId`.
- Match precedence for `listHint`: exact `id`, then exact case-insensitive `slug`, then exact case-insensitive `title`; only if all three miss should the endpoint fall back to default-list or first-match logic.
- For ambiguous hint matches, prefer an existing default list among the matches; return `409 ambiguous_list` only when multiple non-default matches remain.
- For private resolution without a hint, scope default and fallback queries to `actor.senderId`.
- Promotion keeps the same list `id`; it changes visibility and optionally slug/title. Clearing owner fields is required only when target visibility is `shared`.
- `makeDefault` during promotion uses the same owner-scoped default clearing rule already used by list create/update.
- Idempotency keys are accepted in schemas but not enforced in this task.

## Implementation Tasks

### Task 1: Add RED test for default shared resolution
- Write test: in `tests/shopping.test.js`, add `POST /shopping-lists/resolve` test `returns the default shared list when no hint is provided` using actor metadata and expecting `resolution.mode = 'default'` plus `matchedBy = 'visibility'`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "default shared list"` should fail with 404 for missing route.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED default shared resolve coverage"`

### Task 2: Add RED test for private default resolution
- Write test: add `returns the actors private default list when visibility=private and no hint is provided`, seeding two private lists for different owners and expecting only the caller's default to resolve.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "private default list"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED private resolve coverage"`

### Task 3: Add RED tests for hint precedence and ambiguity
- Write test: add one test that resolves by `id`, one by case-insensitive `slug`, one by case-insensitive `title`, and one that returns `409 ambiguous_list` with `matches` when two non-default lists match a hint.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "ambiguous_list|case-insensitive|resolves by"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED hint resolution coverage"`

### Task 4: Add RED test for not-found resolution
- Write test: add `returns 404 list_not_found when no list can be resolved` covering a private resolution for an actor with no lists and a missing hint.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "list_not_found when no list can be resolved"` should fail with 404 route-not-found or missing expected body.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED resolve not-found coverage"`

### Task 5: Implement resolve prepared statements and route
- Write test: none; satisfy Tasks 1–4.
- Verify fail: confirm at least one of the new resolve tests is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add a request schema for `POST /shopping-lists/resolve`, add prepared statements for exact-id lookup, exact slug/title lookups, default-list lookup, and fallback list lookup, then implement small JS selection logic that returns `{ list, resolution }`, `404`, or `409` as required.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "resolve"` should pass.
- Commit: `git commit -m "feat: add list resolution endpoint"`

### Task 6: Add RED test for promote happy path
- Write test: add `promotes a private list to shared and clears owner fields`, expecting response `{ sourceList, list }`, updated visibility, null owner, and optional title/slug update support.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "promotes a private list to shared"` should fail with 404 for missing route.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED promote happy-path coverage"`

### Task 7: Add RED tests for promote makeDefault and not found
- Write test: add one test that `makeDefault=true` on promote clears other shared defaults but does not affect unrelated private defaults, and one test that unknown `listId` returns `404 list_not_found`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "makeDefault=true|unknown listId"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED promote edge-case coverage"`

### Task 8: Add RED OpenAPI coverage for new routes
- Write test: extend the existing swagger test block to assert `/shopping-lists/resolve` and `/shopping-lists/{listId}/promote` exist with request/response schemas, including `idempotencyKey` on promote.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"` should fail because the new paths are absent.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED schema coverage for resolve and promote"`

### Task 9: Implement promote prepared statements and route
- Write test: none; satisfy Tasks 6–8.
- Verify fail: confirm at least one new promote test is failing immediately before implementation.
- Implement: in `routes/shopping.js`, add prepared statements for promote lookups and updates, add `POST /shopping-lists/:listId/promote` with schema, clear owner fields when promoting to shared, optionally update `title` and `slug`, run shared-default clearing when `makeDefault` is true, and return the source/private metadata plus updated list summary.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "promote|documents list routes"` should pass.
- Commit: `git commit -m "feat: add list promotion endpoint"`

### Task 10: Run the full suite and inspect route ordering
- Write test: none.
- Verify fail: not applicable.
- Implement: no code change unless a route-order failure appears; ensure `/shopping-lists/resolve` is registered before `/:listId` and `/shopping-lists/:listId/promote` remains distinct.
- Verify pass: `npm test` should pass with all tests green.
- Commit: `git commit -m "test: verify shopping list management endpoints"`

## Verification Commands

- `npx vitest run tests/shopping.test.js --testNamePattern "resolve"`
- `npx vitest run tests/shopping.test.js --testNamePattern "promote"`
- `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"`
- `npm test`

## Notes For Implementer

- Reuse `rowToList` for both new endpoints; do not invent a second list serializer.
- Keep the ambiguous response shape minimal: `id`, `slug`, `title`, `visibility` only.
- Prefer small helper functions for hint normalization and match selection over deeply nested route handlers.
- Do not mix item-operation logic into this task; item endpoints remain out of scope.
