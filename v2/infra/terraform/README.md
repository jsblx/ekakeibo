# Terraform: v2 in production on AWS, the small shape

One small ARM machine (Caddy for TLS, the app as a container) and RDS PostgreSQL on a private network, as in the production plan and the host comparison (option A). The owner runs `terraform`; the step-by-step runbook is `v2/docs/aws-runbook.md`, written separately. Every value in this folder is a placeholder: the repository is public.

**Never applied.** `terraform fmt -check`, `terraform init -backend=false` and `terraform validate` passed with Terraform 1.17.3 and the providers in the lock file. `plan` and `apply` were never tried: there was no AWS account. Everything that only AWS can answer is under [Not tried](#not-tried).

## Files

| File | What it describes |
| --- | --- |
| `versions.tf` | Terraform 1.11 or later, the providers, the S3 backend with `use_lockfile`, the fixed names |
| `variables.tf` | The variables below |
| `network.tf` | VPC, one public subnet (machine), two private subnets (database), the firewall rules |
| `machine.tf` | The machine, its fixed address, its rights, its first-boot setup, the SSM document that runs the helper |
| `files/ekakeibo.sh` | The helper, installed as `/usr/local/bin/ekakeibo` |
| `database.tf` | RDS PostgreSQL and its master password |
| `parameters.tf` | The names in Parameter Store |
| `storage.tf` | The dump bucket, the image repository, the log groups |
| `alarm.tf` | The health check, its alarm and e-mail, and the DNS record if the zone is at Route 53 |
| `github.tf` | GitHub's OIDC provider and the role of the deploy workflow |
| `outputs.tf` | The outputs below |
| `terraform.tfvars.example`, `backend.hcl.example` | Copy without `.example`, fill in; the copies are ignored by git |
| `.terraform.lock.hcl` | The exact provider versions, for macOS and Linux, Intel and ARM |

## Variables

| Name | Default | Meaning |
| --- | --- | --- |
| `region` | none | AWS region of everything except the alarm |
| `domain_name` | none | The name of the app, such as `money.example.com` |
| `machine_size` | `t4g.small` | EC2 instance type, ARM |
| `database_size` | `db.t4g.micro` | RDS instance class |
| `postgresql_version` | `18` | Major version. If AWS refuses 18 at the micro size, change this one line to `17` and apply again |
| `github_repository` | none | `OWNER/NAME`: the only repository that may assume the deploy role |
| `alarm_email` | none | Where the health alarm mails. AWS sends a confirmation link once |
| `hosted_zone_id` | empty | Route 53 zone of the domain. Empty: no DNS record; enter the output `address` at your DNS host |

## Outputs

| Name | For |
| --- | --- |
| `region`, `deploy_role_arn`, `registry_url`, `instance_id`, `helper_document`, `public_origin` | The deploy workflow (`.github/workflows/v2-deploy.yml`): each is a variable, not a secret, of the GitHub environment `production`, under the same name in capitals (`REGION`, `DEPLOY_ROLE_ARN`, ...) |
| `dump_bucket`, `parameter_path`, `database_host`, `public_origin`, `log_groups`, `alarm_topic_arn` | The runbook |
| `address`, `dns` | The A record of the domain |

## State

In an S3 bucket that the owner creates once by hand; Terraform does not make its own. Locking is S3's own (`use_lockfile`), no DynamoDB table.

```bash
cp backend.hcl.example backend.hcl            # fill in
cp terraform.tfvars.example terraform.tfvars  # fill in
terraform init -backend-config=backend.hcl
```

## Secrets and the state

- **Master password of the database:** an ephemeral random value, given to RDS through `password_wo` and to Parameter Store through `value_wo`. It is in no plan, no state and no file. Terraform also writes `ADMIN_DATABASE_URL` and `REHEARSAL_DATABASE_URL` (the same instance, database `postgres`) that way, so the owner never types it. To change it, raise `master_password_version` in `database.tf` and apply.
- **The other settings** (`DATABASE_URL`, `OWNER_DATABASE_URL`, `OWNER_PASSWORD`, `SERVER_PASSWORD`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN`): Terraform makes the name with the value `PLACEHOLDER`, also through `value_wo`, and never reads or writes the value again. The owner sets the real one with `aws ssm put-parameter --overwrite`. This is on purpose not `value` with `ignore_changes`: that would copy the real value into the state at every refresh.
- The state still names the account, the domain and the e-mail address, so the state bucket stays private.
- Database addresses end in `?sslmode=verify-full`. RDS refuses connections without TLS (`rds.force_ssl`).

## The helper on the machine

`/usr/local/bin/ekakeibo`, run as root: by the owner in a Session Manager shell, by the deploy workflow through the SSM document `helper_document` with one parameter, `arguments`.

| Command | What it does |
| --- | --- |
| `ekakeibo start IMAGE_TAG` | Pulls the image, replaces the app container (`127.0.0.1:3000`, restarts with the machine), remembers the tag |
| `ekakeibo run IMAGE_TAG COMMAND...` | A one-off container that runs `COMMAND` in the image |
| `ekakeibo backup [IMAGE_TAG]` | `node scripts/backup.ts` in the image, the file to `s3://BUCKET/dumps/`, and kept on the machine as the newest dump. Without a tag: the remembered one. A weekly timer calls it (Sunday 18:00 UTC) |
| `ekakeibo status` | The remembered tag and the containers |

What the image must fit (the image is built in another part of this work):

- The server listens on `PORT=3000` with `HOST=0.0.0.0` and `TRUSTED_PROXIES=1`; the helper sets all three.
- The server gets `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_ORIGIN` from Parameter Store, read at each `start`. After changing a value, run `start` again.
- `run` gives every parameter of the path by its name. Because the scripts work as the owner role, `DATABASE_URL` and `BACKUP_DATABASE_URL` are there the value of `OWNER_DATABASE_URL`; the server's own address is `SERVER_DATABASE_URL`.
- `run` mounts `/dumps`; the newest dump is `/dumps/latest.sql`. A rehearsal is `ekakeibo run IMAGE_TAG node scripts/rehearse-migrations.ts /dumps/latest.sql`.
- Commands are given relative to the image's working directory, which must hold `scripts/`, `server/` and `migrations/`, with `pg_dump` and `psql` installed.
- Amazon's certificate bundle is mounted and named in `NODE_EXTRA_CA_CERTS` and `PGSSLROOTCERT`.
- Through the SSM document, arguments may hold letters, digits, spaces and `. _ : / = @ + , -` only.

The setup runs at the machine's first boot only. After changing the helper or the setup, replace the machine on purpose (`terraform apply -replace=aws_instance.machine`) and start the app again.

## Not tried

- `terraform plan` and `terraform apply`, and so everything on AWS: that the rules, names and rights are accepted, that the machine's first boot ends well, that Caddy gets its certificate.
- PostgreSQL 18 at `db.t4g.micro`.
- The helper on a real machine. Only its syntax was checked, and its reading of the parameters with a made-up answer.
- That the driver and `pg_dump` verify the RDS certificate with the mounted bundle and `sslmode=verify-full`.
- The deploy workflow was never run, so also not: that the deploy role's rights are enough for it. It uses only the helper's `backup`, `run` and `start`; the helper needed no new command.
- If the account already has an OIDC provider for GitHub, `apply` stops at that resource: import it (`terraform import aws_iam_openid_connect_provider.github ARN`).
