---
name: branch-pr
description: Create a branch and open a pull request with gh pr create. Use when the user says "open a PR", "branch and open PR", or changes are ready to review.
---

# Branch + PR

Two steps: branch from `main`, then open the PR.

## Create branch

`<type>` is the conventional commit prefix (`feat`, `fix`, `docs`, `refactor`, `test`, `chore`); scope names the area, short names the change (e.g. `feat/auth-oauth`).

```bash
git switch -c <type>/<scope>-<short> main
```

## Open PR

`--fill` takes the title and body from the branch's conventional commits.

```bash
gh pr create --base main --fill
```

Prints the PR URL. Never open draft PRs.
