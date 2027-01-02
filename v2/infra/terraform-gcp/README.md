# Terraform: v2 in production on GCP, with the database at Supabase

The v2 container as a Cloud Run service (no instance while nobody uses it, never more than one), the operational scripts as Cloud Run jobs from the same image, a nightly dump into a Cloud Storage bucket, images in Artifact Registry, settings in Secret Manager, and a keyless sign-in for the deploy workflow: option J of the host comparison. The database is PostgreSQL at Supabase and is not in Terraform; only its addresses arrive, as secrets. The owner runs `terraform`. Every value in this folder is a placeholder: the repository is public.

The AWS shape in [`../terraform`](../terraform) stays as it is; the two do not meet.

**Never applied.** `terraform fmt -check`, `terraform init -backend=false` and `terraform validate` passed with Terraform 1.17.3 and the provider in the lock file. `plan` and `apply` were never tried: there was no GCP project. Everything that only GCP can answer is under [Not tried](#not-tried).

## Files

| File | What it describes |
| --- | --- |
| `versions.tf` | Terraform 1.11 or later, the provider, the Cloud Storage backend, the fixed names, the APIs that are switched on |
| `variables.tf` | The variables below |
| `storage.tf` | The dump bucket and the image repository |
| `secrets.tf` | The names in Secret Manager |
| `service.tf` | The Cloud Run service, its account, that it is public, and the domain mapping |
| `jobs.tf` | The Cloud Run jobs, their account, and the scheduler of the nightly backup |
| `github.tf` | The workload identity pool and provider for GitHub, and the deploy account with its rights |
| `outputs.tf` | The outputs below |
| `terraform.tfvars.example`, `backend.hcl.example` | Copy without `.example`, fill in; the copies are ignored by git |
| `.terraform.lock.hcl` | The exact provider version, for macOS and Linux, Intel and ARM |

## Variables

| Name | Default | Meaning |
| --- | --- | --- |
| `project_id` | none | The id of the GCP project |
| `region` | `us-west1` | Region of everything: Oregon, as the database at Supabase. The free allowances of Cloud Run and Cloud Storage count in `us-west1`, `us-central1` and `us-east1` only |
| `github_repository` | none | `OWNER/NAME`: the only repository that may sign in as the deploy account |
| `domain_name` | none | The name of the app: a subdomain such as `money.example.com`, or the bare domain |
| `image_tag` | empty | Tag of the image the service and jobs are created with. Empty: Google's sample container, until the deploy workflow puts the first real image in. Terraform never changes the image afterwards |

## Outputs

| Name | For |
| --- | --- |
| `project_id`, `region`, `workload_identity_provider`, `deploy_service_account`, `registry_url`, `registry_host`, `service_name`, `job_names`, `public_origin` | The deploy workflow: variables, not secrets, of the GitHub environment `production` |
| `dump_bucket`, `secret_names`, `service_url`, `job_names`, `public_origin` | The runbook |
| `dns_records` | The records the owner adds by hand at Route 53: one CNAME for a subdomain, A and AAAA records for the bare domain |

## State

In a Cloud Storage bucket that the owner creates once by hand, with versioning on; Terraform does not make its own. Cloud Storage locks the state by itself.

```bash
cp backend.hcl.example backend.hcl            # fill in
cp terraform.tfvars.example terraform.tfvars  # fill in
terraform init -backend-config=backend.hcl
```

## Secrets and the state

- Terraform makes the nine names: `DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_ORIGIN` and `SUPABASE_CA_CERTIFICATE` (read by the service and the jobs), and `OWNER_DATABASE_URL`, `ADMIN_DATABASE_URL`, `OWNER_PASSWORD` and `SERVER_PASSWORD` (the jobs only).
- Each gets a first version that says `PLACEHOLDER`, because Cloud Run refuses a service or job whose secret has no version. It goes through the write-only argument (`secret_data_wo`): no value is in a plan or the state, and Terraform never reads one back.
- The owner adds each real value as a new version, and Cloud Run takes the latest when a new instance or job run starts:

  ```bash
  printf '%s' 'THE VALUE' | gcloud secrets versions add DATABASE_URL --data-file=-
  gcloud secrets versions add SUPABASE_CA_CERTIFICATE --data-file=PATH/TO/THE/DOWNLOADED/CERTIFICATE.crt
  ```

- `SUPABASE_CA_CERTIFICATE` is not a variable but a file: mounted at `/certificates/supabase-ca.crt` and named in `NODE_EXTRA_CA_CERTS` and `PGSSLROOTCERT`. Database addresses end in `?sslmode=verify-full`.
- The state still names the project, the domain and the repository, so the state bucket stays private.

## The service and the jobs

- The service listens on port 3000 with `HOST=0.0.0.0` and `TRUSTED_PROXIES=1`, one CPU that is paid only during requests, 512 MiB, and anyone may call it: sign-in is the app's own.
- The jobs run `node scripts/job.ts COMMAND` with the dump bucket as the folder `/dumps`:

  | Job | Command | Secrets it gets |
  | --- | --- | --- |
  | `ekakeibo-migrate` | `migrate` | `OWNER_DATABASE_URL` |
  | `ekakeibo-backup` | `backup`; also run every night at 09:00 UTC by Cloud Scheduler | `OWNER_DATABASE_URL` |
  | `ekakeibo-rehearse` | `rehearse` | none |
  | `ekakeibo-owner` | `people list`, unless another is given at the run | `OWNER_DATABASE_URL`, `ADMIN_DATABASE_URL`, `OWNER_PASSWORD`, `SERVER_PASSWORD` |

- The owner's one-off commands go through `ekakeibo-owner`, with the command given at the run:

  ```bash
  gcloud run jobs execute ekakeibo-owner --region REGION --wait --args=scripts/job.ts,roles
  gcloud run jobs execute ekakeibo-owner --region REGION --wait --args=scripts/job.ts,restore,ekakeibo-2027-01-31T090000Z.sql
  gcloud run jobs execute ekakeibo-owner --region REGION --wait --args=scripts/job.ts,people,allow,you@example.com
  ```

- The deploy workflow puts each new image into the service and the jobs; Terraform ignores the image from then on.

## The domain

`terraform apply` asks Cloud Run to serve the app under `domain_name`. Two things are the owner's, by hand:

1. Before the apply: verify the domain as yours at Google (Search Console), with the account that runs `terraform`. Without it the mapping is refused.
2. After the apply: enter the records of the output `dns_records` at Route 53. Cloud Run then gets the certificate itself, which can take from minutes to a day.

## Not tried

- `terraform plan` and `terraform apply`, and so everything on GCP: that the names, roles and rights are accepted, and that the first apply goes through in one pass (APIs that were just switched on can take a minute; apply again if one is "not enabled" yet).
- **Domain mapping** is a Preview feature of Cloud Run: that it is offered in the region, that the certificate arrives, and what exactly `dns_records` lists.
- **Cloud Scheduler's free allowance** (three jobs per billing account, as far as known): not checked against the current price list. This uses one.
- **The bucket as a folder in the jobs** (Cloud Storage FUSE): that the mount works with the options `uid=1000` and `gid=1000`, that the image's user `node` can write a dump there and list the folder, and that the jobs' memory (1 GiB, 2 GiB for the rehearsal) is enough, since a container's own files count as memory.
- That the deploy account's rights are enough for the workflow, and no more than it needs: `roles/run.developer` on the service and each job, `roles/run.viewer` on the project to read executions and operations, `roles/artifactregistry.writer` on the repository, and acting as the two runtime accounts. The workflow was never run.
- That GitHub's token carries the subject `repo:OWNER/NAME:environment:production`, which the provider's condition asks for.
- That the driver, `pg_dump` and `psql` verify Supabase's pooler with the mounted certificate and `sslmode=verify-full`.
- The cleanup of old images (the three newest stay, others go after a week).
