# Task 165: v2 on AWS with Terraform, up to the point where the owner runs it

The owner decided: AWS, described in Terraform. Everything is written so that the owner can follow one runbook from an empty AWS account to v2 behind Google sign-in. **Nothing was applied or created in any cloud:** there was no AWS account and no credentials. `v1/` was not touched. No package was added.

## What was built

| # | Part | What it is |
| - | ---- | ---------- |
| 1 | Owner rule | `v2/AGENTS.md` says the host is AWS and the infrastructure is described in Terraform. No other owner rule changed |
| 2 | Container image | `v2/Dockerfile`: the built server for ARM and Intel, with the operational scripts, the migrations and `pg_dump` and `psql`, so backup, rehearsal, migration, the roles script and the people list run from the same image. `pnpm test:image` (`v2/scripts/test-image.ts`) builds it, starts it against a throwaway PostgreSQL, asks the health answer and checks that it refuses to start with a setting missing. The job `V2 Container Image` runs that on pull requests |
| 3 | Terraform | `v2/infra/terraform`: network and firewall rules, one `t4g.small` machine with Caddy for TLS and no SSH, private RDS PostgreSQL at `db.t4g.micro` with 35 days of point-in-time restore, the dump bucket and a weekly dump, the image registry, the names in Parameter Store, logs, a Route 53 health check with an alarm by e-mail, the short-lived role for the GitHub workflow, and a DNS record if a zone is given. State in an S3 bucket the owner creates, with S3's own locking. The master password of the database is ephemeral and reaches AWS through write-only arguments: it is in no plan, state or file. PostgreSQL is 18 by default; 17 is one line. A helper on the machine, `ekakeibo`, starts an image, runs a script in it and takes a backup |
| 4 | Deploy workflow | `.github/workflows/v2-deploy.yml`: started by hand only, waits for the owner's approval in the GitHub environment `production`. Deploy: the three suites green on the exact commit, build and push, backup, rehearsal on a restored copy inside AWS, migrate, start, health check. Rollback: any earlier image again. Image only: for the first setup |
| 5 | Owner's documents | `v2/docs/aws-runbook.md`: a numbered checklist for a phone, from what to create by hand to restore, rollback and cost, each step with its command and what it should print, each untried step marked. `v2/docs/go-live.md` points at it, says how each of its steps is done on AWS, and lost the section for the other host. `v2/AGENTS.md` and `v2/README.md` point at the new files |

## What was validated, and how

| Check | Ran? | Result |
| ----- | ---- | ------ |
| `terraform fmt -check -recursive` | Yes, in this part, with Terraform 1.17.3 fetched into a temporary folder outside the repository (checksum compared) | Passes |
| `terraform init -backend=false`, then `terraform validate` | Yes, the same binary, on a copy of the folder | "The configuration is valid." |
| The helper `files/ekakeibo.sh` | Syntax only (`bash -n`) | Passes |
| The deploy workflow parses | Yes, as YAML (Ruby's parser): one trigger, `workflow_dispatch`, and twelve steps. Not checked by GitHub itself | Parses |
| The image builds, `pnpm test:image` | **No, not in this part:** the computer has no `docker` command and its container service was not running. The job `V2 Container Image` is meant to run it on GitHub; no run of it was seen from here | Not known |
| The runbook's shell pieces (the hidden prompt, the rewriting of a database address) | Yes, in zsh and bash, with a stand-in for the `aws` command | Work |
| `pnpm check` in `v2/` | Yes, in this part, on 31 Dec 2026 | Passes: lint, types, and 1292 unit tests in 58 files |
| `pnpm test:db`, `pnpm test:e2e` | No, in this part: only documents changed | Not run |

## What was never tried

- `terraform plan` and `terraform apply`, and so everything on AWS: that the rules, names and rights are accepted, that the machine's first boot ends well, that Caddy gets its certificate, that the alarm mails.
- The deploy workflow: no deploy, no rollback, no first image. So also not that the deploy role's rights are enough, nor the owner's approval in the environment `production`.
- The helper on a real machine, Session Manager, and the scripts run through it (roles, migration, people, backup, rehearsal).
- PostgreSQL 18 at the micro size. AWS's size table does not name it; the fallback to 17 is one line.
- That the RDS master user may grant membership in `ekakeibo_server`, and that the driver and `pg_dump` verify the RDS certificate.
- A restore on AWS: neither the weekly dump into a new database nor a point-in-time restore of RDS, nor pointing the app at the result.
- Sign-in with the real Google, on any address.
- Every command of the runbook that talks to AWS or GitHub, and the lines it says they print.
- The prices: about 33 USD a month is the host comparison's figure for N. Virginia, partly not verified, and without the health check, the alarm, the logs and the stored images.

## Left open

- After a point-in-time restore that is kept, Terraform still describes the old instance. Moving it to the new one is not written.
- The sheet loader on AWS: how the snapshot file reaches the machine and the container is not built.
