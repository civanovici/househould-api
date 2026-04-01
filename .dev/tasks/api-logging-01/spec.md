# Task: api-logging-01
**Feature:** api-logging
**Goal:** Add pino-roll as a production dependency so the rotating file transport is available at runtime.
**Branch:** feature/api-logging-01

## Context
The logging feature uses pino-roll to write daily-rotating log files alongside stdout. This task installs the package before any code changes are made, keeping the dependency change isolated and reviewable on its own.

## Acceptance Criteria
- [ ] `npm install pino-roll` completes without error
- [ ] `package.json` lists `"pino-roll"` under `dependencies` (not `devDependencies`)
- [ ] `package-lock.json` is updated to reflect the new package

## Scope
**In scope:**
- Running `npm install pino-roll` in the project root
- Committing `package.json` and `package-lock.json`

**Out of scope:**
- Any changes to `index.js` or other source files
- Configuring or using pino-roll in any way

## Dependencies
- Depends on: none
- Blocks: api-logging-03

## Notes
The project uses npm as its package manager (Node 22, ESM). The package must land in `dependencies`, not `devDependencies`, because it is required at runtime.
