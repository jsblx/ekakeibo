# The nightly plain dumps, and the one before each deploy, under dumps/. The jobs see the bucket
# as the folder /dumps.
resource "google_storage_bucket" "dumps" {
  # Bucket names are unique in the whole of Google Cloud; the project id already is.
  name     = "${var.project_id}-ekakeibo-dumps"
  location = var.region # A regional bucket in a US free-tier region: 5 GB free.

  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # A dump that is overwritten or deleted by mistake stays as an old version.
  versioning {
    enabled = true
  }

  # 90 days after it was written a dump is deleted, and so is any old version of that age: the
  # deleted dump becomes an old version first, and the same rule removes that at its next pass.
  lifecycle_rule {
    condition {
      age        = 90
      with_state = "ANY"
    }
    action {
      type = "Delete"
    }
  }

  depends_on = [google_project_service.apis]
}

# The image of the app.
resource "google_artifact_registry_repository" "app" {
  repository_id = local.name
  location      = var.region
  format        = "DOCKER"
  description   = "The image of ekakeibo v2: the service and the jobs."

  # The three newest images stay, for a rollback; older ones go after a week. The free allowance
  # is half a gigabyte, so the list is kept short.
  cleanup_policies {
    id     = "keep-newest"
    action = "KEEP"
    most_recent_versions {
      keep_count = 3
    }
  }

  cleanup_policies {
    id     = "delete-older"
    action = "DELETE"
    condition {
      older_than = "7d"
    }
  }

  depends_on = [google_project_service.apis]
}

locals {
  registry_url = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.app.repository_id}/${local.name}"
}
