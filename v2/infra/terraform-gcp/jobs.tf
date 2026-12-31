# The operational scripts, as Cloud Run jobs from the same image: each runs
# "node scripts/job.ts COMMAND" (scripts/job.ts, docs/production-settings.md).

locals {
  # The settings of each job are only the ones its command needs.
  jobs = {
    migrate = {
      args    = ["migrate"]
      secrets = ["OWNER_DATABASE_URL"]
      memory  = "1Gi"
    }
    backup = {
      args    = ["backup"]
      secrets = ["OWNER_DATABASE_URL"]
      memory  = "1Gi"
    }
    # No database address and no password: it starts a PostgreSQL inside its own container.
    rehearse = {
      args    = ["rehearse"]
      secrets = []
      memory  = "2Gi"
    }
    # The owner's one-off commands: restore FILE, roles, people ... The command is given at each
    # run, in place of the harmless one here:
    #   gcloud run jobs execute ekakeibo-owner --args=scripts/job.ts,restore,FILE --wait
    owner = {
      args    = ["people", "list"]
      secrets = ["OWNER_DATABASE_URL", "ADMIN_DATABASE_URL", "OWNER_PASSWORD", "SERVER_PASSWORD"]
      memory  = "1Gi"
    }
  }
  # Memory: a container's own files (the dump before it is copied to the bucket, the rehearsal's
  # PostgreSQL) are kept in memory on Cloud Run, so the jobs get more than the service.
}

# The jobs' own account: it reads every secret, and reads and writes the dumps.
resource "google_service_account" "jobs" {
  account_id   = "${local.name}-jobs"
  display_name = "ekakeibo: the Cloud Run jobs"

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "jobs" {
  for_each = google_secret_manager_secret.settings

  secret_id = each.value.id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.jobs.member
}

resource "google_storage_bucket_iam_member" "jobs" {
  bucket = google_storage_bucket.dumps.name
  role   = "roles/storage.objectUser"
  member = google_service_account.jobs.member
}

resource "google_cloud_run_v2_job" "job" {
  for_each = local.jobs

  name                = "${local.name}-${each.key}"
  location            = var.region
  deletion_protection = false

  template {
    template {
      service_account = google_service_account.jobs.email
      max_retries     = 0 # A failed migration or restore is looked at, not tried again.
      timeout         = "1800s"

      containers {
        image   = local.image
        command = ["node"]
        args    = concat(["scripts/job.ts"], each.value.args)

        resources {
          limits = {
            cpu    = "1"
            memory = each.value.memory
          }
        }

        env {
          name  = "DUMPS_DIR"
          value = "/dumps"
        }
        env {
          name  = "NODE_EXTRA_CA_CERTS"
          value = local.ca_path
        }
        env {
          name  = "PGSSLROOTCERT"
          value = local.ca_path
        }

        dynamic "env" {
          for_each = toset(each.value.secrets)
          content {
            name = env.key
            value_source {
              secret_key_ref {
                secret  = google_secret_manager_secret.settings[env.key].secret_id
                version = "latest"
              }
            }
          }
        }

        volume_mounts {
          name       = "dumps"
          mount_path = "/dumps"
        }
        volume_mounts {
          name       = "ca"
          mount_path = local.ca_folder
        }
      }

      # The dump bucket as a folder (Cloud Storage FUSE). The image runs as the user "node"
      # (1000), so the files are shown as that user's.
      volumes {
        name = "dumps"
        gcs {
          bucket        = google_storage_bucket.dumps.name
          read_only     = false
          mount_options = ["uid=1000", "gid=1000"]
        }
      }

      volumes {
        name = "ca"
        secret {
          secret = google_secret_manager_secret.settings[local.ca_secret].secret_id
          items {
            version = "latest"
            path    = local.ca_file
          }
        }
      }
    }
  }

  lifecycle {
    # As for the service: the deploy workflow puts each new image in.
    ignore_changes = [
      template[0].template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_secret_manager_secret_version.placeholder,
    google_secret_manager_secret_iam_member.jobs,
    google_storage_bucket_iam_member.jobs,
  ]
}

# The nightly dump: Cloud Scheduler runs the backup job, as an account that may do only that.
resource "google_service_account" "scheduler" {
  account_id   = "${local.name}-scheduler"
  display_name = "ekakeibo: the nightly backup's scheduler"

  depends_on = [google_project_service.apis]
}

resource "google_cloud_run_v2_job_iam_member" "scheduler" {
  name     = google_cloud_run_v2_job.job["backup"].name
  location = var.region
  role     = "roles/run.invoker"
  member   = google_service_account.scheduler.member
}

resource "google_cloud_scheduler_job" "backup" {
  name      = "${local.name}-nightly-backup"
  region    = var.region
  schedule  = "0 9 * * *" # Every night at 09:00 UTC: after midnight everywhere in North America.
  time_zone = "Etc/UTC"

  http_target {
    http_method = "POST"
    uri         = "https://run.googleapis.com/v2/${google_cloud_run_v2_job.job["backup"].id}:run"

    oauth_token {
      service_account_email = google_service_account.scheduler.email
    }
  }

  depends_on = [google_project_service.apis]
}
