# The settings of the app and its jobs, in Secret Manager, under the names that
# docs/production-settings.md and scripts/job.ts use.

locals {
  # Read by the service, and by the jobs.
  server_secrets = [
    "DATABASE_URL",         # postgres://ekakeibo_app.PROJECTREF:SERVER_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
    "GOOGLE_CLIENT_ID",     #
    "GOOGLE_CLIENT_SECRET", #
    "PUBLIC_ORIGIN",        # https://DOMAIN
    local.ca_secret,        # Supabase's CA certificate, the PEM file as it is downloaded
  ]

  # Read by the jobs only: never given to the service.
  job_secrets = [
    "OWNER_DATABASE_URL", # postgres://ekakeibo_owner.PROJECTREF:OWNER_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
    "ADMIN_DATABASE_URL", # postgres://postgres.PROJECTREF:ADMIN_PASSWORD@POOLER_HOST:5432/postgres?sslmode=verify-full
    "OWNER_PASSWORD",     #
    "SERVER_PASSWORD",    #
  ]

  # The certificate is not an environment variable but a file: mounted in every container, and
  # named in NODE_EXTRA_CA_CERTS (the driver) and PGSSLROOTCERT (pg_dump and psql).
  ca_secret = "SUPABASE_CA_CERTIFICATE"
  ca_folder = "/certificates"
  ca_file   = "supabase-ca.crt"
  ca_path   = "${local.ca_folder}/${local.ca_file}"
}

resource "google_secret_manager_secret" "settings" {
  for_each = toset(concat(local.server_secrets, local.job_secrets))

  secret_id = each.key

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

# Terraform makes each name with a first version that says PLACEHOLDER, because Cloud Run refuses
# a service or job whose secret has no version. It goes through the write-only argument, so no
# value is in the state, and Terraform never reads a value back. The owner adds the real value as
# a new version (gcloud secrets versions add NAME --data-file=-); Cloud Run takes the latest.
resource "google_secret_manager_secret_version" "placeholder" {
  for_each = google_secret_manager_secret.settings

  secret                 = each.value.id
  secret_data_wo         = "PLACEHOLDER"
  secret_data_wo_version = 1
}
