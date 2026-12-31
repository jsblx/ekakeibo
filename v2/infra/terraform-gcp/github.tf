# The deploy workflow gets short-lived rights from GitHub's own sign-in (OIDC, workload identity
# federation): no key is stored at GitHub.
resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "${local.name}-github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }

  # Only jobs of the one repository that run in its environment "production", which waits for
  # the owner's approval.
  attribute_condition = "assertion.sub == \"repo:${var.github_repository}:environment:production\""
}

# What the workflow signs in as.
resource "google_service_account" "deploy" {
  account_id   = "${local.name}-deploy"
  display_name = "ekakeibo: the deploy workflow"

  depends_on = [google_project_service.apis]
}

resource "google_service_account_iam_member" "github_signs_in" {
  service_account_id = google_service_account.deploy.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/${var.github_repository}"
}

# Push and read images, in the one repository.
resource "google_artifact_registry_repository_iam_member" "deploy" {
  repository = google_artifact_registry_repository.app.name
  location   = var.region
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.deploy.member
}

# Put a new image into the one service ...
resource "google_cloud_run_v2_service_iam_member" "deploy" {
  name     = google_cloud_run_v2_service.app.name
  location = var.region
  role     = "roles/run.developer"
  member   = google_service_account.deploy.member
}

# ... and into the jobs, and run them.
resource "google_cloud_run_v2_job_iam_member" "deploy" {
  for_each = google_cloud_run_v2_job.job

  name     = each.value.name
  location = var.region
  role     = "roles/run.developer"
  member   = google_service_account.deploy.member
}

# Read how a run of a job and a change of the service ended: executions and operations are not
# under one service or job, so reading (and only reading) is for the project's Cloud Run.
resource "google_project_iam_member" "deploy_reads" {
  project = var.project_id
  role    = "roles/run.viewer"
  member  = google_service_account.deploy.member
}

# Whoever changes a service or job must be allowed to act as the account it runs as.
resource "google_service_account_iam_member" "deploy_acts_as" {
  for_each = {
    server = google_service_account.server.name
    jobs   = google_service_account.jobs.name
  }

  service_account_id = each.value
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy.member
}
