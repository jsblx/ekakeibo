terraform {
  # 1.11 or later: write-only arguments keep even the placeholder of a secret out of the state.
  required_version = ">= 1.11"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.12"
    }
  }

  # Bucket and prefix come at init from backend.hcl, which is not committed:
  #   terraform init -backend-config=backend.hcl
  # Cloud Storage locks the state by itself.
  backend "gcs" {}
}

provider "google" {
  project = var.project_id
  region  = var.region

  default_labels = { project = local.name }
}

locals {
  name = "ekakeibo"

  # The image the service and the jobs are created with. The deploy workflow puts the real one in
  # afterwards, and Terraform then leaves it alone (ignore_changes). Without a tag it is Google's
  # sample container, so that the first apply works while the registry is still empty.
  image = (var.image_tag != ""
    ? "${local.registry_url}:${var.image_tag}"
  : "us-docker.pkg.dev/cloudrun/container/hello")
}

# What everything else needs switched on. Left on when the rest is destroyed.
resource "google_project_service" "apis" {
  for_each = toset([
    "artifactregistry.googleapis.com",
    "cloudscheduler.googleapis.com",
    "dns.googleapis.com",
    "iam.googleapis.com",
    "iamcredentials.googleapis.com",
    "run.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
    "sts.googleapis.com",
  ])

  service            = each.key
  disable_on_destroy = false
}
