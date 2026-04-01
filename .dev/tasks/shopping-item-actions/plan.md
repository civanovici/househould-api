# Plan: shopping-item-actions
**Feature:** Item operations on named lists
**Goal:** Add list-scoped item mutation endpoints so the API can add, update, remove, check, uncheck, and bulk-clear items for a resolved shopping list.
**Architecture approach:** Extend `routes/shopping.js` with top-level prepared statements for list existence checks, item CRUD, text-match resolution, and list-summary counts. Implement the static item action routes before the parametric `:itemId` routes, reuse `rowToItem` plus a small `listSummary` helper for consistent response shapes, and keep ambiguity handling centralized so remove/check/uncheck share the same exact-match-then-substring behavior.
**Tech stack:** Node.js ESM, Fastify 5, better-sqlite3, Vitest
**Feature branch name:** `feature/shopping-item-actions`
**Task artifacts path:** `.dev/tasks/shopping-item-actions/`

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `tests/shopping.test.js` | Modify | Add RED coverage for all list-scoped item endpoints, route ordering, and schema generation |
| `routes/shopping.js` | Modify | Add prepared statements, helper functions, schemas, and item action routes |

## Design Notes

- All new endpoints must return `404 list_not_found` when `:listId` does not exist; do that check before item lookup or mutation so responses stay consistent.
- `POST /shopping-lists/:listId/items` should insert every item in a single transaction and return both the inserted item payloads and a post-write `listSummary`.
- Text-based resolution for `remove-by-text`, `check`, and `uncheck` follows the same policy: case-insensitive exact match first; if no exact match, case-insensitive substring match; return `409 ambiguous_item` only when multiple matches remain.
- Text-based `check` searches only unchecked items, text-based `uncheck` searches only checked items, and `remove-by-text` searches all items.
- `PATCH /shopping-lists/:listId/items/:itemId` is partial-update only: undefined fields are ignored, `null` does not overwrite stored values, and `updated_at` always changes.
- `POST /shopping-lists/:listId/clear-checked` deletes only checked items and returns updated counts.
- Static routes must be registered before `/:itemId` routes: `/items/remove-by-text`, `/items/check`, `/items/uncheck`, and `/clear-checked` must not be captured as `itemId`.
- Idempotency keys are accepted in schemas but not enforced.
- Route implementation is tightly coupled and should be executed with `executing-plans`, not subagents.

## Implementation Tasks

### Task 1: Add RED test for adding items to a list
- Write test: in `tests/shopping.test.js`, add `POST /shopping-lists/:listId/items` test `adds multiple items atomically and returns listSummary`, posting two items with actor metadata and asserting `201`, two inserted items, stored `addedBy`, and updated unchecked/checked counts.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "adds multiple items atomically"` should fail with 404 for missing route.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED add-items coverage"`

### Task 2: Add RED tests for add-items not found and transactionality
- Write test: add one test that unknown `listId` returns `404 list_not_found`, and one test that a duplicate generated/manual item failure leaves the list unchanged to prove inserts are atomic.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "list_not_found for unknown listId|leaves the list unchanged"` should fail with missing route or missing expected body.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED add-items edge coverage"`

### Task 3: Implement add-items route and top-level statements
- Write test: none; satisfy Tasks 1–2.
- Verify fail: confirm at least one add-items test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add top-level prepared statements for list existence, item insert, post-insert fetch, and list summary counts; add a transaction-backed `POST /shopping-lists/:listId/items` route with Fastify schema; generate item IDs in JS with the existing `item_` prefix convention; store actor metadata into `added_by_sender_id` and `added_by_sender_name`.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "adds multiple items atomically|POST /shopping-lists/:listId/items"` should pass.
- Commit: `git commit -m "feat: add list-scoped item creation endpoint"`

### Task 4: Add RED test for partial item update
- Write test: add `PATCH /shopping-lists/:listId/items/:itemId` test `updates only supplied fields and refreshes updatedAt`, seeding an item and asserting text/note/price partial behavior plus unchanged checked state.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "updates only supplied fields"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED update-item coverage"`

### Task 5: Add RED tests for update-item not found and list scoping
- Write test: add one test for `404 item_not_found` when `itemId` is missing from the specified list, and one test proving an item in another list cannot be updated through the wrong `listId`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "item_not_found|wrong listId"` should fail with missing route or missing expected body.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED update-item edge coverage"`

### Task 6: Implement update-item route
- Write test: none; satisfy Tasks 4–5.
- Verify fail: confirm at least one update-item test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add prepared statements for item fetch/update scoped by `list_id`, then add `PATCH /shopping-lists/:listId/items/:itemId` with schema, partial field handling, refreshed `updated_at`, and `404 item_not_found` for missing items on that list.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "updates only supplied fields|PATCH /shopping-lists/:listId/items/:itemId"` should pass.
- Commit: `git commit -m "feat: add list-scoped item update endpoint"`

### Task 7: Add RED tests for delete by ID
- Write test: add `DELETE /shopping-lists/:listId/items/:itemId` happy-path test asserting the removed `{ id, text }` payload and updated `listSummary`, plus a `404 item_not_found` case.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "DELETE /shopping-lists/:listId/items/:itemId|removed:"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED delete-item-by-id coverage"`

### Task 8: Implement delete by ID route
- Write test: none; satisfy Task 7.
- Verify fail: confirm the delete-by-ID test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add prepared statements for scoped item lookup and delete, then add `DELETE /shopping-lists/:listId/items/:itemId` with schema, `404 item_not_found`, and post-delete `listSummary`.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "DELETE /shopping-lists/:listId/items/:itemId"` should pass.
- Commit: `git commit -m "feat: add list-scoped item delete endpoint"`

### Task 9: Add RED tests for remove-by-text exact, substring, ambiguous, and not found
- Write test: under a new `POST /shopping-lists/:listId/items/remove-by-text` block, add one exact-match test, one substring fallback test, one `409 ambiguous_item` test, and one `404 item_not_found` test.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "remove-by-text|ambiguous_item"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED remove-by-text coverage"`

### Task 10: Implement text-match helper and remove-by-text route
- Write test: none; satisfy Task 9.
- Verify fail: confirm at least one remove-by-text test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add top-level prepared statements for exact and substring text matching scoped by list, add a small helper to choose zero/one/many matches, then add `POST /shopping-lists/:listId/items/remove-by-text` with schema and delete behavior.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "remove-by-text|ambiguous_item"` should pass.
- Commit: `git commit -m "feat: add item removal by text"`

### Task 11: Add RED tests for check and uncheck by itemId
- Write test: add happy-path tests for `POST /shopping-lists/:listId/items/check` and `/uncheck` using `itemId`, asserting checked state, `checkedAt`, and `updatedAt` transitions, plus `404 item_not_found` for missing IDs.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "items/check|items/uncheck|checkedAt"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED check-uncheck by id coverage"`

### Task 12: Add RED tests for check and uncheck by text
- Write test: add one exact/substring happy path for text-based check, one for text-based uncheck, one `409 ambiguous_item` case, and one validation test that neither `itemId` nor `text` provided returns `400`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "ambiguous_item|neither itemId nor text"` should fail with 404 or schema mismatch.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED check-uncheck text coverage"`

### Task 13: Implement check and uncheck routes
- Write test: none; satisfy Tasks 11–12.
- Verify fail: confirm at least one check/uncheck test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add prepared statements for scoped item lookup plus checked-only and unchecked-only text search, add a shared helper for text-based item resolution, then add `POST /shopping-lists/:listId/items/check` and `/uncheck` schemas and handlers updating `checked`, `checked_at`, and `updated_at` correctly.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "items/check|items/uncheck|ambiguous_item"` should pass.
- Commit: `git commit -m "feat: add item check and uncheck endpoints"`

### Task 14: Add RED tests for clear-checked and static route ordering
- Write test: add `POST /shopping-lists/:listId/clear-checked` happy path and `404 list_not_found` tests, plus route-order regression tests proving `/items/remove-by-text`, `/items/check`, `/items/uncheck`, and `/clear-checked` are not treated as `:itemId`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "clear-checked|uses the static"` should fail with 404.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED clear-checked and route-order coverage"`

### Task 15: Implement clear-checked route and route registration order
- Write test: none; satisfy Task 14.
- Verify fail: confirm at least one clear-checked or route-order test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add a prepared statement deleting checked items by list, register all static item action routes before `PATCH/DELETE /shopping-lists/:listId/items/:itemId`, and return `{ clearedCount, listSummary }`.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "clear-checked|uses the static"` should pass.
- Commit: `git commit -m "feat: add clear-checked endpoint"`

### Task 16: Add RED OpenAPI coverage for item routes
- Write test: extend the swagger assertions to verify all new item paths exist with request and response schemas, including `idempotencyKey` on add/check/uncheck/remove-by-text/clear-checked.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"` should fail because the new item paths are absent.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED schema coverage for item actions"`

### Task 17: Final schema polish and full-suite verification
- Write test: none; satisfy Task 16 and any remaining schema gaps.
- Verify fail: confirm the swagger test is failing immediately before implementation.
- Implement: finish any missing response schemas or request-body fields in `routes/shopping.js`; ensure all new prepared statements remain at module top-level.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"` and `npm test` should pass with all tests green.
- Commit: `git commit -m "test: verify shopping item action endpoints"`

## Verification Commands

- `npx vitest run tests/shopping.test.js --testNamePattern "POST /shopping-lists/:listId/items"`
- `npx vitest run tests/shopping.test.js --testNamePattern "PATCH /shopping-lists/:listId/items/:itemId"`
- `npx vitest run tests/shopping.test.js --testNamePattern "remove-by-text|ambiguous_item"`
- `npx vitest run tests/shopping.test.js --testNamePattern "items/check|items/uncheck|checkedAt"`
- `npx vitest run tests/shopping.test.js --testNamePattern "clear-checked|uses the static"`
- `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"`
- `npm test`

## Notes For Implementer

- Prefer one small helper for `listSummary` so add/delete/clear responses stay consistent.
- Reuse `rowToItem` for item payloads where possible; avoid inventing a second item serializer.
- Keep text-match SQL simple and deterministic: exact first, substring second, both case-insensitive.
- Do not reintroduce the removed legacy `/shopping` routes while implementing list-scoped item actions.
