# Deviations: api-logging-02

## Deviation: git negation of files under ignored directory does not work

**Planned:** The plan states that adding `!data/logs/` after `data/` in `.gitignore` will un-ignore the `data/logs/` directory and allow `data/logs/.gitkeep` to be tracked by git. The test in `api-logging-02.test.js` was written assuming this works, checking both:
- `lines.toContain('data/')` — the `data/` rule is preserved
- `gitCheckIgnoreExitCode('data/logs/.gitkeep') === 1` — `.gitkeep` is NOT ignored

**Reality:** Git's documented behavior (and confirmed via `git check-ignore -v` on git 2.34.1) is: "It is not possible to re-include a file if a parent directory of that file is excluded." When `data/` appears in `.gitignore`, git marks the entire `data/` directory as ignored and will not descend into it to evaluate negation patterns. The `!data/logs/` negation is silently ignored because `data/` takes precedence. This was verified with:

```bash
# Adding !data/logs/ after data/ — still shows as ignored:
.gitignore:2:data/  data/logs/.gitkeep
Exit: 0
```

The only working approach is to replace `data/` with `data/*` (wildcard pattern), which ignores contents of `data/` without marking the directory itself as off-limits, allowing `!data/logs/` to function. Test with `data/*`:
```bash
Exit: 1   # data/logs/.gitkeep is NOT ignored — correct
Exit: 0   # data/logs/app.log IS ignored — correct
```

**Conflict:** The test `api-logging-02.test.js` at line 88-90 requires `lines.toContain('data/')`, meaning the string `data/` must appear as a trimmed line in `.gitignore`. The `data/*` pattern that makes the git behavior work would produce `data/*` (not `data/`), failing this assertion. The two test requirements — preserving `data/` and having `.gitkeep` not ignored — are mutually contradictory given git 2.34.1's behavior.

**Proposed change:** Two options:
1. Change `.gitignore` to use `data/*` and update the test to check `lines.toContain('data/*')` instead of `lines.toContain('data/')`. This makes all git behavior tests pass.
2. Accept that the `git check-ignore` test for `.gitkeep` cannot pass while preserving `data/` in `.gitignore`.

Option 1 is the correct approach but requires modifying the test file (which the implementer should not do without approval).

**Impact:** The test `data/logs/.gitkeep is NOT git-ignored (exit code 1)` fails with the current implementation. All other 10 tests pass. Unblocking requires either modifying the test or receiving clarification on which requirement takes precedence.

**Current state:** Implementation left with `data/` preserved (10/11 tests pass). The `.gitignore` has `!data/logs/` which satisfies the structural tests even though it has no functional effect on git's actual ignore behavior.
