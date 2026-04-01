# Plan: api-logging-01
**Feature:** api-logging
**Goal:** Add pino-roll as a production dependency so the rotating file transport is available at runtime.
**Branch:** feature/api-logging-01
**Stack:** Node 22, ESM, npm

## Approach

This task is purely a dependency installation. There is no application logic to write, so there is nothing to test in the Vitest sense. The "test" step is instead a structural assertion: verify that `package.json` lists `pino-roll` under `dependencies` (not `devDependencies`) and that `package-lock.json` has been updated. A single npm install command accomplishes both file changes atomically, after which the verification is a grep against the resulting files.

## Files to Change
| File | Change Type | Reason |
|---|---|---|
| `/home/orin/household-api/package.json` | Modify (via npm) | Adds `"pino-roll"` entry under `dependencies` |
| `/home/orin/household-api/package-lock.json` | Modify (via npm) | Records resolved version and integrity hash for pino-roll |

## Implementation Tasks

### Task 1: Install pino-roll as a production dependency

**Test first:**
- There is no Vitest test for a package install. The pre-condition check below serves as the RED state — it will fail (exit non-zero) before the install because `pino-roll` is absent.
- File: `/home/orin/household-api/package.json`
- Test: Run the command below and confirm it prints nothing (grep finds no match = non-zero exit = expected failure):
  ```bash
  grep '"pino-roll"' /home/orin/household-api/package.json
  ```
- Expected failure: command exits 1, no output — confirming pino-roll is not yet listed.

**Implement:**
- File: `/home/orin/household-api/package.json` and `/home/orin/household-api/package-lock.json`
- Change: Run `npm install pino-roll` from the project root. npm will append the package to the `dependencies` object and regenerate the lockfile.
- Command:
  ```bash
  cd /home/orin/household-api && npm install pino-roll
  ```

**Verify:**
- Run each check; all must pass:
  ```bash
  # 1. pino-roll appears in dependencies (not devDependencies)
  node -e "
    const pkg = JSON.parse(require('fs').readFileSync('package.json', 'utf8'));
    if (!pkg.dependencies['pino-roll']) { console.error('FAIL: not in dependencies'); process.exit(1); }
    if (pkg.devDependencies && pkg.devDependencies['pino-roll']) { console.error('FAIL: wrongly in devDependencies'); process.exit(1); }
    console.log('OK: pino-roll in dependencies =>', pkg.dependencies['pino-roll']);
  "

  # 2. package-lock.json records the package
  node -e "
    const lock = JSON.parse(require('fs').readFileSync('package-lock.json', 'utf8'));
    const entry = lock.packages['node_modules/pino-roll'];
    if (!entry) { console.error('FAIL: not in package-lock.json'); process.exit(1); }
    console.log('OK: pino-roll in lockfile, version =>', entry.version);
  "

  # 3. Module resolves (not a broken install)
  node -e "import('pino-roll').then(() => console.log('OK: import resolves')).catch(e => { console.error('FAIL:', e.message); process.exit(1); })"
  ```
- Expected: all three checks print an `OK:` line and exit 0.

**Commit:** `chore: add pino-roll production dependency`

---

## Interfaces and Contracts

None — this task introduces no new functions, types, or API surfaces. The sole contract is: after the commit, any file in the project may `import pinoRoll from 'pino-roll'` and it will resolve at runtime.

## Notes for Implementer

- Run `npm install pino-roll` (no `--save-dev` flag). The `--save` flag is the default in npm 5+, so no extra flag is needed to land it under `dependencies`.
- Do not manually edit `package.json`. Let npm manage both files to ensure the lockfile stays consistent.
- The existing test suite (`npm test`) should continue to pass unchanged — this task touches no source files. Run `npm test` after the install as a final sanity check before committing.
- Commit only `package.json` and `package-lock.json`. Do not stage `node_modules/` or any other files.
