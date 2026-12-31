# Why no check ran on pull request 59

Written 31 Dec 2026. Pull request 59 (branch `mac-studio-main`, merged as `77da643` on
31 Dec 2026 00:02 CST, which is 06:02 UTC) got no GitHub Actions run, and neither did `main`
after the merge.

## Finding

**The cause is not in the repository.** The workflow files are valid, unchanged since
24 Dec 2026, and their triggers match what pull request 59 changed. Nothing in the commits
explains a missing run. Nothing was changed in the workflows.

**The cause itself was not found**, because it can only be seen on GitHub and `gh` could not
be used from here: the sandbox this work ran in may not read `gh`'s configuration
(`~/.config/gh/config.yml: operation not permitted`). So no run list, no check list and no
Actions settings were read. The owner has to look; the places are listed below, in order.

## What was checked (verified here)

| Check | Result |
| --- | --- |
| Each file in `.github/workflows` parsed as YAML (Ruby's built-in parser; no package added) | All five parse: `ci.yml`, `pr-checks.yml`, `update-e2e-snapshots.yml`, `v2-checks.yml`, `v2-e2e.yml` |
| Tabs, Windows line ends, byte-order mark in the workflow files | None |
| Last change to the workflow files | 24 Dec 2026 (`37fdd55`). The folder is byte-identical at the base (`a252726`), the pull request's head (`408d176`), the merge (`77da643`) and today |
| Files changed (`git diff --stat a252726 77da643`) | 253 files: 247 under `v2/`, 5 under `docs/`, `README.md`. None under `.github/` |
| Skip markers (`[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]`, `skip-checks`) in the 92 commits and the merge commit | None |
| `v2/.node-version` | Exists (`24`) |
| Merge conflict | Not possible: the base `a252726` is an ancestor of the head (92 commits ahead, 0 behind), and replaying the merge locally gives exactly the tree of `77da643` |
| Branch in the same repository, not a fork | Yes (`jsblx/mac-studio-main` in the merge message), so the approval rule for outside contributors does not apply |

Triggers as parsed, against those 253 files:

| Workflow | Trigger | Should it have run? |
| --- | --- | --- |
| `pr-checks` | `pull_request` to `main`, no path filter | Yes, on the pull request. Its two jobs would be skipped by their `if` (no `v1` change), but the run and the job `Detect v1 changes` would still appear |
| `v2-checks` | `pull_request` to `main`, no path filter; `push` to `main` with `v2/**` | Yes, on both. `V2 Lint, Types & Unit Tests` and `V2 Database Tests` would run, since `v2` changed |
| `v2-e2e` | `pull_request` and `push` to `main`, both with `v2/**` | Yes, on both. 253 changed files is under the 300-file limit of GitHub's path filter |
| `ci` (v1 deploy) | `push` to `main` with `v1/**` | No, correctly: nothing under `v1/` changed |
| `update-e2e-snapshots` | by hand only | No, correctly |

The telling point: `pr-checks` and `v2-checks` have **no path filter** on pull requests. No
file content, path or job condition can stop them from at least starting. That all three stayed
silent on the pull request and on the push points to something that applies to the whole
repository or account, not to one workflow.

## Ruled out

- Syntax error in a workflow file (verified).
- Path filters not matching (verified).
- A skip marker in a commit message (verified).
- A change to the workflows by pull request 59 (verified).
- A merge conflict on the pull request (verified from the commits; the Checks tab would confirm).
- The outside-contributor approval rule (verified: same repository).
- A missing `v2/.node-version` (verified; and it would fail a run, not prevent one).

## GitHub's status on those days (read from githubstatus.com's public feed, no sign-in)

- 30 Dec 12:13 to 16:21 UTC: "Delays in Actions runner group updates", minor, Actions.
- 30 Dec 20:05 UTC to 31 Dec 00:19 UTC: "Run start delays for Actions runners", minor, Actions.

Both were about runs starting late, not about runs missing, and both were marked resolved before
the last commit of the pull request (31 Dec 04:45 UTC) and the merge (06:02 UTC). The feed was
last updated 05:44 UTC, before the merge, so anything posted later is not covered. **Inferred:**
an incident is an unlikely cause, unless the pull request was opened during the second one; a
delayed run would still be in the list of runs by now.

## Where to look, in order

1. **The repository's Actions tab.**
   - A banner at the top: workflows disabled, or a spending limit or billing problem.
   - The left column: is any of `pr-checks`, `v2-checks`, `v2-e2e` marked disabled?
   - The list of runs, filtered by branch `mac-studio-main`, then by branch `main`, then by event
     `pull_request` and `push`. Look around 30 Dec 22:45 CST (last push to the branch) and
     31 Dec 00:02 CST (the merge). A run that failed in a few seconds with a billing message, or
     one still queued, is an answer too.
2. **Settings, Actions, General.**
   - "Actions permissions": are Actions allowed for this repository, and for all actions
     (the workflows use `actions/checkout`, `actions/setup-node`, `actions/upload-artifact`)?
   - "Approval for running workflows": not expected to apply (same-repository branch), but check.
3. **Pull request 59, Checks tab and the timeline.** Whether it shows any check at all, when the
   pull request was opened, and whether it ever showed "This branch has conflicts" (a conflicted
   pull request gets no `pull_request` run; the commits say it should not have). Also who or what
   opened it: a pull request opened with the built-in `GITHUB_TOKEN` of another workflow starts
   no run.
4. **The account's Billing page, Actions minutes**, if the repository was private on
   30 and 31 Dec. The public-ready sweep (`aced938`) came after the merge, which suggests it was.
   **Inferred, and the first thing to check:** a private repository whose included minutes are
   used up, or whose account has a payment problem, is the usual reason for every workflow going
   silent at once while the same files worked on pull request 58. From memory, GitHub usually
   shows such runs as failed at once with a billing note rather than hiding them, so step 1 should
   show them if this is it.
5. **githubstatus.com**, the history for 30 and 31 Dec 2026, for anything posted after
   31 Dec 05:44 UTC.

With `gh` signed in, the same in four commands:

```
gh run list --branch mac-studio-main --limit 20
gh run list --branch main --limit 20
gh pr checks 59
gh api repos/OWNER/REPO/actions/permissions
```

## Verified and inferred, in short

- **Verified:** the workflow files are sound and should have run; no cause in the repository.
- **Not seen:** the runs, the checks, the Actions settings and the billing state (no `gh` access).
- **Inferred:** the cause sits at the level of the repository's or account's Actions settings or
  billing, because workflows without a path filter stayed silent too.

To prove Actions work again once the setting is found: push any commit touching `v2/` to a pull
request against `main`; `Detect v2 changes`, `V2 Lint, Types & Unit Tests`, `V2 Database Tests`
and `V2 Playwright Tests` should all appear.
