# CLAUDE.md — Project Context

## Stack

| Setting | Value |
| Language | Node.js ESM, Fastify 5, better-sqlite3 |
| Runtime | Node 22 |
| Package manager | npm |

## Commands

```bash
# Install dependencies
npm install

# Run tests (full suite)
npm test

# Run tests (single file or pattern)
npm test -- --testPathPattern=auth

# Start dev server
PORT=8400 node index.js
```

## Project Structure

```
index.js              # entry point: DB setup, auth hook, swagger, plugin registration
routes/
  shopping.js         # shopping list — CRUD for items across lists
  recipes.js          # food recipes
  home-assistant.js   # home automation
data/
  household.db        # SQLite database (WAL mode)
references/       # skills and API definitions for AI agents
```

## Architecture Decisions

- All DB queries use prepared statements (better-sqlite3 `db.prepare()`) — never string-interpolate SQL
- Auth is enforced via a Fastify `onRequest` hook — all routes except /health and /docs are protected
- All routes must declare a Fastify schema (used for Swagger generation)
- SQLite WAL mode — do not change journal_mode

## Testing Conventions

| Setting | Value |
|---|---|
| Test framework | Vitest |
| Test file naming |  *.test.ts,  |
| Test location |  tests/  |

## Code Style


## Security Requirements

- Always use prepared statements — never string-interpolate SQL (better-sqlite3 .prepare())
- Bearer token auth must be checked via the onRequest hook — never inline in a route handler
- Tokens come from env vars HOUSEHOLD_TOKEN_MIRA and HOUSEHOLD_TOKEN_ORI — never hardcode


## Patterns to Follow

- Each domain lives in its own file under routes/ and exports a default async Fastify plugin function
- index.js only handles: DB init, auth hook, swagger registration, and app.register() calls — no route handlers
- New domains get a new file in routes/ — never add routes directly to index.js
- All routes include a Fastify schema (tags, summary, body, response shapes) for Swagger
- DB prepared statements are defined at module top-level, not inside handlers

## Patterns to Avoid

- Never use db.exec() for user-supplied data — always db.prepare()
- Never add routes that skip the auth hook without explicitly marking them as public (like /health)
- Do not add ORM dependencies — better-sqlite3 with prepared statements is intentional


## Task Artifacts Location

```
.dev/tasks/<task-id>/
  spec.md          # written by orchestrator
  plan.md          # written by planner
  deviations.md    # written by implementer (if any deviations)
  review.md        # written by code-reviewer
  test-results.md  # written by test-runner
```
