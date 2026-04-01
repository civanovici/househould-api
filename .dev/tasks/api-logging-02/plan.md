# Plan: api-logging-02
**Feature:** api-logging
**Goal:** Create `data/logs/.gitkeep` on disk and update `.gitignore` so log files are never committed while the marker file is tracked.
**Branch:** feature/api-logging-02
**Stack:** Node.js ESM, Vitest

## Approach

The `.gitignore` already has `data/` on line 2, which blanket-suppresses everything under `data/`, including the `data/logs/.gitkeep` marker we need to track. The fix is to add a negation entry `!data/logs/.gitkeep` after the existing `data/` line, plus explicit ignore entries `data/logs/*.log` and `data/logs/*.log.*` to block log files even though `data/` already covers them (explicit entries communicate intent and survive future `.gitignore` refactors). The test is a filesystem/gitignore structural assertion — no application code changes at all.

## Files to Change

| File | Change Type | Reason |
|---|---|---|
| `tests/api-logging-02.test.js` | Create | Vitest assertions that `.gitkeep` exists and `.gitignore` has the correct entries |
| `.gitignore` | Modify | Add negation for `.gitkeep` and explicit log-file suppression lines |
| `data/logs/.gitkeep` | Create | Marker so the empty directory is tracked in git |

## Implementation Tasks

### Task 1: Write the failing test file (RED)
**Test first:**
- File: `/home/orin/household-api/tests/api-logging-02.test.js`
- Tests to write:
  1. `data/logs/.gitkeep exists on disk`
  2. `.gitignore contains data/logs/*.log`
  3. `.gitignore contains data/logs/*.log.*`
  4. `.gitignore contains !data/logs/.gitkeep negation`
  5. `.gitignore still contains the data/ rule`
  6. `git check-ignore reports data/logs/.gitkeep as NOT ignored`
  7. `git check-ignore reports a .log file as ignored`
- Expected failure: tests 1, 2, 3, 4, and 6 will fail because neither the directory/file nor the `.gitignore` additions exist yet. Tests 5 and 7 pass immediately (already true).

**Implement:**
- File: `/home/orin/household-api/tests/api-logging-02.test.js`
- Use `import { existsSync, readFileSync } from 'fs'` and `import { resolve } from 'path'` and `import { execSync } from 'child_process'` for the `git check-ignore` assertions.
- Key code:
  ```js
  import { describe, it, expect } from 'vitest'
  import { existsSync, readFileSync } from 'fs'
  import { resolve } from 'path'
  import { execSync } from 'child_process'

  const PROJECT_ROOT = resolve(import.meta.dirname, '..')
  const GITIGNORE_PATH = resolve(PROJECT_ROOT, '.gitignore')
  const GITKEEP_PATH = resolve(PROJECT_ROOT, 'data/logs/.gitkeep')

  let gitignoreContent
  try {
    gitignoreContent = readFileSync(GITIGNORE_PATH, 'utf8')
  } catch {
    gitignoreContent = null
  }

  describe('data/logs/.gitkeep — marker file exists on disk', () => {
    it('data/logs/.gitkeep exists', () => {
      expect(existsSync(GITKEEP_PATH)).toBe(true)
    })
  })

  describe('.gitignore — log file suppression entries', () => {
    it('.gitignore can be read', () => {
      expect(gitignoreContent).not.toBeNull()
    })

    it('still contains the data/ rule', () => {
      const lines = gitignoreContent.split('\n').map(l => l.trim())
      expect(lines).toContain('data/')
    })

    it('contains data/logs/*.log', () => {
      const lines = gitignoreContent.split('\n').map(l => l.trim())
      expect(lines).toContain('data/logs/*.log')
    })

    it('contains data/logs/*.log.*', () => {
      const lines = gitignoreContent.split('\n').map(l => l.trim())
      expect(lines).toContain('data/logs/*.log.*')
    })

    it('contains !data/logs/.gitkeep negation after the data/ rule', () => {
      const lines = gitignoreContent.split('\n').map(l => l.trim())
      const dataIdx = lines.indexOf('data/')
      const negationIdx = lines.indexOf('!data/logs/.gitkeep')
      expect(negationIdx).toBeGreaterThan(-1)
      expect(negationIdx).toBeGreaterThan(dataIdx)
    })
  })

  describe('git check-ignore — effective ignore status', () => {
    it('data/logs/.gitkeep is NOT git-ignored after negation', () => {
      let exitCode
      try {
        execSync('git check-ignore --quiet data/logs/.gitkeep', {
          cwd: PROJECT_ROOT,
          stdio: 'pipe',
        })
        exitCode = 0
      } catch (err) {
        exitCode = err.status
      }
      // exit code 1 means "not ignored" — that is what we want
      expect(exitCode).toBe(1)
    })

    it('data/logs/app.log IS git-ignored', () => {
      let exitCode
      try {
        execSync('git check-ignore --quiet data/logs/app.log', {
          cwd: PROJECT_ROOT,
          stdio: 'pipe',
        })
        exitCode = 0
      } catch (err) {
        exitCode = err.status
      }
      // exit code 0 means "is ignored"
      expect(exitCode).toBe(0)
    })
  })
  ```

**Verify:**
- Run: `cd /home/orin/household-api && npm test -- --testPathPattern=api-logging-02`
- Expected: Tests for `.gitkeep` existence, the log-suppression lines, and the negation line all fail (RED). The `data/` rule test and the `app.log` ignored test may already pass.

**Commit:** `test: add failing tests for api-logging-02 gitignore and marker file`

---

### Task 2: Create the `data/logs/` directory and `.gitkeep` marker

**Test first:** (tests already written in Task 1 — Task 2 implements until they pass)

**Implement:**
- Action: Create the directory and an empty marker file.
- Command to run (implementer executes this in the shell):
  ```bash
  mkdir -p /home/orin/household-api/data/logs
  touch /home/orin/household-api/data/logs/.gitkeep
  ```
- This is a pure filesystem operation. No source files change.

**Verify:**
- Run: `cd /home/orin/household-api && npm test -- --testPathPattern=api-logging-02`
- Expected: The `data/logs/.gitkeep exists` test now passes. The three `.gitignore` entry tests and the `git check-ignore` negation test still fail.

**Commit:** (hold — commit after all tests green)

---

### Task 3: Update `.gitignore` with negation and log-suppression entries

**Test first:** (tests already written in Task 1)

**Implement:**
- File: `/home/orin/household-api/.gitignore`
- Current content (line numbers for reference):
  ```
  1: node_modules/
  2: data/
  3: references/
  4: .env
  5: *.db
  6: *.db-shm
  7: *.db-wal
  8: (blank)
  ```
- Insert three lines immediately after line 2 (`data/`):
  ```
  data/logs/*.log
  data/logs/*.log.*
  !data/logs/.gitkeep
  ```
- Final relevant block should read:
  ```
  node_modules/
  data/
  data/logs/*.log
  data/logs/*.log.*
  !data/logs/.gitkeep
  references/
  .env
  *.db
  *.db-shm
  *.db-wal
  ```
- Note on git negation rules: in `.gitignore`, a negation pattern (`!`) only un-ignores a path if none of its *parent directories* are ignored. Because `data/` ignores the `data/` directory itself, git will not descend into it to check file-level patterns — the negation for `data/logs/.gitkeep` is applied at a **file** level under an **ignored directory**, which git does not support directly. The correct approach is to negate the `data/logs/` directory first, then re-ignore the log files within it:
  ```
  node_modules/
  data/
  !data/logs/
  data/logs/*.log
  data/logs/*.log.*
  references/
  .env
  *.db
  *.db-shm
  *.db-wal
  ```
  With this pattern, `data/` ignores everything under `data/`, `!data/logs/` un-ignores the `data/logs/` directory so git descends into it, `data/logs/*.log` and `data/logs/*.log.*` then re-suppress log files, and `.gitkeep` (which matches neither log pattern) becomes tracked.

  The test for `!data/logs/.gitkeep` in Task 1 should instead be written as a test for `!data/logs/` (see note in Interfaces section). The implementer should use `!data/logs/` as the negation line, not `!data/logs/.gitkeep`, because git cannot negate a file inside a fully-ignored directory.

**Verify:**
- Run: `cd /home/orin/household-api && git check-ignore -v data/logs/.gitkeep`
- Expected: no output (exit code 1 = not ignored)
- Run: `cd /home/orin/household-api && git check-ignore -v data/logs/app.2024-01-01.log`
- Expected: matched by `data/logs/*.log` rule
- Run: `cd /home/orin/household-api && npm test -- --testPathPattern=api-logging-02`
- Expected: all tests pass (GREEN)

**Commit:** `chore: add data/logs gitkeep and gitignore entries for api-logging-02`

---

## Interfaces and Contracts

### `.gitignore` negation behavior — important constraint

Git cannot un-ignore a file whose *parent directory* is ignored. The `data/` rule on line 2 ignores the entire `data/` directory. To make `data/logs/.gitkeep` trackable, the `data/logs/` directory itself must be un-ignored first with `!data/logs/`. The test in Task 1 checks for `!data/logs/.gitkeep` as written in the spec notes, but the implementer should adjust this:

- **Negation line to add:** `!data/logs/` (not `!data/logs/.gitkeep`)
- **Test assertion to match:** update the test in Task 1 to check `lines.toContain('!data/logs/')` instead of `lines.toContain('!data/logs/.gitkeep')`

This is a divergence from the spec's suggestion — the spec says "a negation like `!data/logs/.gitkeep`" but git's documented behavior requires negating the directory, not the file inside an ignored directory. Confirm with `git check-ignore -v data/logs/.gitkeep` after each attempt.

### Final `.gitignore` block order (required)

The order of entries is load-bearing — later rules override earlier ones:

```
data/          ← ignores all of data/
!data/logs/    ← un-ignores the logs/ subdirectory (allows git to descend)
data/logs/*.log     ← re-ignores .log files
data/logs/*.log.*   ← re-ignores rotated .log.N files
```

### Test file contract

The test at `/home/orin/household-api/tests/api-logging-02.test.js` must:
- Use only Node.js built-ins (`fs`, `path`, `child_process`) — no new npm packages
- Use `import.meta.dirname` (ESM, Node 22) to resolve `PROJECT_ROOT`
- Execute `git check-ignore` via `execSync` with `cwd: PROJECT_ROOT` and `stdio: 'pipe'` to capture exit codes without polluting test output
- Be self-contained: if `.gitignore` cannot be read, the test that requires it should fail with a clear message, not throw

## Notes for Implementer

1. **Order matters in `.gitignore`.** A negation only applies if it appears after the rule it overrides. Always add `!data/logs/` after `data/`, not before.

2. **Directory negation vs. file negation.** `!data/logs/.gitkeep` will NOT work when `data/` is already ignored because git stops descending into ignored directories. Use `!data/logs/` to un-ignore the directory, allowing git to then apply per-file patterns inside it.

3. **`git check-ignore` exit codes.** Exit 0 = the path is ignored. Exit 1 = the path is not ignored (this is the success case for `.gitkeep`). Exit 128 = error (e.g., not in a git repo). The test must distinguish exit 1 (good) from exit 128 (error).

4. **The `data/` rule must be preserved.** `household.db` and the WAL files must remain suppressed. The `!data/logs/` negation only un-ignores that one subdirectory.

5. **No changes to `index.js` or `package.json`.** This task is purely filesystem + gitignore. The spec explicitly marks those as out of scope.

6. **Vitest test pattern match.** The test runner is invoked as `npm test -- --testPathPattern=api-logging-02`. The test file must be named `api-logging-02.test.js` under `tests/` to be picked up.

7. **The `data/` directory already exists** with `household.db` inside. Only `data/logs/` needs to be created — do not delete or move `household.db`.
