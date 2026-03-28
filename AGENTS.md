# AGENTS.md

## Project

- Name: `household-api`
- Runtime: Node.js 22
- Module system: ESM
- Framework: Fastify 5
- Database: `better-sqlite3` with SQLite WAL mode
- Package manager: `npm`

## Key Commands

- Install dependencies: `npm install`
- Run full test suite: `npm test`
- Run a single test file: `npx vitest run tests/shopping.test.js`
- Start the API: `PORT=8400 node index.js`

## Architecture

- `index.js` is the entry point only.
- Domain routes live in `routes/`.
- Shopping routes currently live in `routes/shopping.js`.
- Tests live in `tests/`.
- Task artifacts live in `.dev/tasks/`.

## Non-Negotiable Conventions

- Use prepared statements with `db.prepare()` for user data. Never string-interpolate SQL.
- Keep auth in the Fastify `onRequest` hook. Do not inline bearer-token checks in route handlers.
- All routes need Fastify schemas for request validation and Swagger generation.
- New domains belong in their own `routes/<domain>.js` plugin file.
- Use explicit file extensions in ESM imports.
- Do not change SQLite `journal_mode = WAL`.

## Testing Conventions

- Test runner: Vitest
- Primary pattern for HTTP tests: `app.inject()`
- Prefer real in-memory SQLite over mocks for route tests
- Test files use `tests/*.test.js`

## Task Workflow

- Specs: `.dev/tasks/<task-id>/spec.md`
- Plans: `.dev/tasks/<task-id>/plan.md`
- Deviations: `.dev/tasks/<task-id>/deviations.md`
- Reviews: `.dev/tasks/<task-id>/review.md`
- Test results: `.dev/tasks/<task-id>/test-results.md`

Recommended flow:
1. Decompose feature work into task specs.
2. Create a task plan before implementation.
3. Write failing tests first.
4. Implement to green while following the plan.
5. Review for spec conformance and code quality.
6. Run the full suite before closing the task.

## Current WIP

- Active area: shopping list API refactor and expansion.
- Implemented in progress: extraction to `routes/shopping.js` and part of the multi-list work.
- Existing task artifacts:
  - `shopping-extract-plugin`
  - `shopping-multi-list`
  - `shopping-list-management`
  - `shopping-item-actions`
  - `shopping-capabilities`

## Codex Project Layer

- Project agents live in `.codex/agents/`.
- Project command docs live in `.codex/commands/`.
- Global process skills already exist on this machine under `/home/orin/.agents/skills`, so this project only needs local overrides and workflow prompts.
