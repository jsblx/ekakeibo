# Terraform: v2 in production on GCP, with the database at Supabase

The v2 container as a Cloud Run service (no instance while nobody uses it, never more than one), the operational scripts as Cloud Run jobs from the same image, a nightly dump into a Cloud Storage bucket, images in Artifact Registry, settings in Secret Manager, a Cloud DNS zone for the app's own name, and a keyless sign-in for the deploy workflow: option J of the host comparison. The database is PostgreSQL at Supabase and is not in Terraform; only its addresses arrive, as secrets. The owner runs `terraform`. Every value in this folder is a placeholder: the repository is public.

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
| `dns.tf` | The Cloud DNS zone of the app's own name, the records in it, and the account that may change this one zone |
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
| `domain_name` | none | The name of the app: a subdomain such as `money.example.com`, never the bare domain. The app gets a DNS zone for this name and everything under it |
| `extra_names` | empty | More names under `domain_name`, by their first part, each with `type`, `rrdatas` and, if wanted, `ttl` (300): `preview = { type = "CNAME", rrdatas = ["ghs.googlehosted.com."] }` makes `preview.money.example.com` |
| `image_tag` | empty | Tag of the image the service and jobs are created with. Empty: Google's sample container, until the deploy workflow puts the first real image in. Terraform never changes the image afterwards |

## Outputs

| Name | For |
| --- | --- |
| `project_id`, `region`, `workload_identity_provider`, `deploy_service_account`, `registry_url`, `registry_host`, `service_name`, `job_names`, `public_origin` | The deploy workflow: variables, not secrets, of the GitHub environment `production` |
| `dump_bucket`, `secret_names`, `service_url`, `job_names`, `public_origin` | The owner's steps for setting up and deploying, kept outside the repository |
| `name_servers` | The name servers of the app's zone: what goes, once, into one NS record in the zone of the domain itself, by a pull request in the owner's repository `cloud-foundations` |
| `dns_zone`, `dns_service_account` | The app's zone, and the account that may change it and no other |
| `domain_mapping_records` | What Cloud Run says the name must point at. For comparing with `dns.tf` only; nothing to add by hand |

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

## The domain and its DNS

DNS has two levels, by the owner's decision of 1 January 2027.

- **The domain itself** (`example.com`): a Cloud DNS zone that the owner's separate private repository `cloud-foundations` manages, with Terraform and a pipeline, by the owner's decision of 2 January 2027: "Yes, pipeline may hold the key to change dns. We will save secrets in the CI/CD so that changes still require a PR." So a record of the domain changes by a pull request there, not by hand in a console, and that pipeline's account holds the right to change the zone. Nothing here reads or changes that zone. The domain is registered at Squarespace, which only points at that zone's name servers.
- **The app's own name** (`domain_name`, such as `money.example.com`) and everything under it: the zone `ekakeibo-app`, made here. Terraform puts in it what the domain mapping needs, and the `extra_names`.

`terraform apply` makes the zone and asks Cloud Run to serve the app under `domain_name`. Two things are the owner's, each once:

1. Before the apply, by hand: verify the domain as yours at Google (Search Console), with the account that runs `terraform`. Without it the mapping is refused.
2. After the apply, by a pull request in `cloud-foundations`: hand the app's name down to its zone. In its file of DNS records, `gcp/foundation/dns_records.tf`, add one NS record for the first part of `domain_name` that holds the four servers of the output `name_servers`, each ending in a dot:

   ```hcl
   "money-NS" = {
     name    = "money"
     type    = "NS"
     ttl     = 3600
     rrdatas = [
       "ns-cloud-x1.googledomains.com.",
       "ns-cloud-x2.googledomains.com.",
       "ns-cloud-x3.googledomains.com.",
       "ns-cloud-x4.googledomains.com.",
     ]
   }
   ```

   The pull request shows the plan and the merge applies it. Do not add the record in the console: the pipeline's apply would then fail, because the record already exists. From then on every name at or under `domain_name` is answered by the app's zone, and no later change needs `cloud-foundations`. Cloud Run then gets the certificate itself, which can take from minutes to a day.

The step-by-step way for both is in the owner's steps for setting up and deploying, which the owner keeps outside the repository.

**The records in the app's zone.** The name of the app is the top of its zone, where DNS allows no CNAME. So it gets four A and four AAAA records with the addresses of Google's front end for domain mappings, which are written in `dns.tf`, not the CNAME to `ghs.googlehosted.com` that Cloud Run names for a subdomain. A name from `extra_names` is not the top and may be a CNAME.

**Who may change DNS.** Whoever runs `terraform apply` makes the zone, and needs the right to make zones in the project for that: the owner, with their own account. For anything automated there is the service account `ekakeibo-dns` (output `dns_service_account`). It has exactly one right: the role `roles/dns.admin` on the managed zone `ekakeibo-app`, given with `google_dns_managed_zone_iam_member`. This Terraform gives no DNS role on the project, to any account. So it can read and change the records of this zone, and the zone itself, and cannot list, make or change another zone. It has no key, and nobody may act as it until the owner says who. The account that changes the domain's zone is another one: the pipeline's in `cloud-foundations`, which holds `roles/dns.admin` on its own project. If the app is put in that same project, that account can change the app's zone too.

## Not tried

- `terraform plan` and `terraform apply`, and so everything on GCP: that the names, roles and rights are accepted, and that the first apply goes through in one pass (APIs that were just switched on can take a minute; apply again if one is "not enabled" yet).
- **Domain mapping** is a Preview feature of Cloud Run: that it is offered in the region, that the certificate arrives, and what exactly `domain_mapping_records` lists.
- **The app's zone:** that the NS record goes in through the pipeline of `cloud-foundations`, that a name handed down from the domain's zone answers, that Cloud Run accepts a subdomain that points at it with A and AAAA records in place of the CNAME, and that the eight addresses in `dns.tf` are still the ones Google lists.
- **The one right of `ekakeibo-dns`:** that `roles/dns.admin` on the one zone is enough for Terraform or `gcloud` to change its records, and that it reaches no other zone.
- **The price of Cloud DNS:** a zone is billed each month (0.20 USD as far as known, not checked against the current price list); there is no free allowance.
- **Cloud Scheduler's free allowance** (three jobs per billing account, as far as known): not checked against the current price list. This uses one.
- **The bucket as a folder in the jobs** (Cloud Storage FUSE): that the mount works with the options `uid=1000` and `gid=1000`, that the image's user `node` can write a dump there and list the folder, and that the jobs' memory (1 GiB, 2 GiB for the rehearsal) is enough, since a container's own files count as memory.
- That the deploy account's rights are enough for the workflow, and no more than it needs: `roles/run.developer` on the service and each job, `roles/run.viewer` on the project to read executions and operations, `roles/artifactregistry.writer` on the repository, and acting as the two runtime accounts. The workflow was never run.
- That GitHub's token carries the subject `repo:OWNER/NAME:environment:production`, which the provider's condition asks for.
- That the driver, `pg_dump` and `psql` verify Supabase's pooler with the mounted certificate and `sslmode=verify-full`.
- The cleanup of old images (the three newest stay, others go after a week).
