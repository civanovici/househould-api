# Plan: shopping-capabilities
**Feature:** Capabilities discovery endpoint
**Goal:** Add `GET /shopping-lists/capabilities` so clients can discover supported shopping backend features without hardcoded assumptions.
**Architecture approach:** Add a single static Fastify route in `routes/shopping.js` that returns a hardcoded capabilities object with no database access. Register it before `GET /shopping-lists/:listId` so Fastify treats `capabilities` as a static path, and extend the existing swagger test block so the documented response shape stays locked to the route contract.
**Tech stack:** Node.js ESM, Fastify 5, better-sqlite3, Vitest
**Feature branch name:** `feature/shopping-capabilities`
**Task artifacts path:** `.dev/tasks/shopping-capabilities/`

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `tests/shopping.test.js` | Modify | Add RED coverage for the capabilities route, route ordering, and OpenAPI schema |
| `routes/shopping.js` | Modify | Add the static capabilities route and response schema |

## Design Notes

- The route response is static and should not touch SQLite.
- `supportsIdempotency` must remain `false` because idempotency keys are accepted but not enforced anywhere in the current implementation.
- The route must be registered before `/:listId` so `/shopping-lists/capabilities` is not captured as a list detail route.
- This task is tightly coupled and small; execute it with `executing-plans`, not subagents.

## Implementation Tasks

### Task 1: Add RED test for capabilities response shape
- Write test: in `tests/shopping.test.js`, add `GET /shopping-lists/capabilities` test `returns the supported shopping capabilities object`, asserting status `200` and the exact boolean/string-array payload from the spec.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "supported shopping capabilities object"` should fail with 404 for missing route.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED shopping capabilities coverage"`

### Task 2: Add RED test for static route ordering
- Write test: add `uses the static /shopping-lists/capabilities route rather than treating capabilities as a listId`, asserting the response has capability fields instead of `list_not_found` from the list detail route.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "static /shopping-lists/capabilities route"` should fail because the route is absent or misrouted.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED capabilities route-order coverage"`

### Task 3: Implement capabilities route
- Write test: none; satisfy Tasks 1–2.
- Verify fail: confirm at least one capabilities test is still failing immediately before implementation.
- Implement: in `routes/shopping.js`, add a hardcoded capabilities object and register `GET /shopping-lists/capabilities` before `GET /shopping-lists/:listId`, with a Fastify response schema matching the spec and no `security: []` override.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "capabilities"` should pass.
- Commit: `git commit -m "feat: add shopping capabilities endpoint"`

### Task 4: Add RED OpenAPI coverage for capabilities
- Write test: extend the existing swagger block to assert `/shopping-lists/capabilities` exists and its `200` response schema documents `supportsIdempotency`, `supportsPromotion`, `supportsAmbiguityResponses`, and `visibilities`.
- Verify fail: `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"` should fail because the new path is absent from the schema assertions.
- Implement: do not implement yet.
- Verify pass: not yet.
- Commit: `git commit -m "test: add RED schema coverage for shopping capabilities"`

### Task 5: Final schema verification and full-suite run
- Write test: none; satisfy Task 4 and any schema omissions.
- Verify fail: confirm the swagger test is failing immediately before final schema polish.
- Implement: finish any missing schema fields in `routes/shopping.js`; ensure the route remains before `/:listId`.
- Verify pass: `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"` and `npm test` should pass with all tests green.
- Commit: `git commit -m "test: verify shopping capabilities endpoint"`

## Verification Commands

- `npx vitest run tests/shopping.test.js --testNamePattern "capabilities"`
- `npx vitest run tests/shopping.test.js --testNamePattern "documents list routes"`
- `npm test`

## Notes For Implementer

- Keep the response literal close to the route handler so later feature-flag updates are obvious.
- Do not add database reads or dynamic feature probing for this task.
- Preserve the existing auth behavior by not overriding route security settings.
