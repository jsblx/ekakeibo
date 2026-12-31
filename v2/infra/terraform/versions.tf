terraform {
  # 1.11 or later: write-only arguments and ephemeral values keep the database password out of the state.
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.9"
    }
  }

  # Bucket, key and region come at init from backend.hcl, which is not committed:
  #   terraform init -backend-config=backend.hcl
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = local.name }
  }
}

# Route 53 publishes the metrics of its health checks in us-east-1 only, so the alarm and its
# topic live there, whatever the region of the rest.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = { Project = local.name }
  }
}

locals {
  name           = "ekakeibo-production"
  parameter_path = "/ekakeibo/production"
}
