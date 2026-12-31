variable "project_id" {
  description = "The id (not the name or the number) of the GCP project that holds everything."
  type        = string
}

variable "region" {
  description = "GCP region of everything. Cloud Run's and Cloud Storage's free allowances count only in us-central1, us-east1 and us-west1."
  type        = string
  default     = "us-central1"
}

variable "github_repository" {
  description = "The one GitHub repository whose deploy workflow may sign in as the deploy service account, as OWNER/NAME."
  type        = string
}

variable "domain_name" {
  description = "The name the app is reached at, without https://: a subdomain such as money.example.com, or the bare domain."
  type        = string
}

variable "image_tag" {
  description = "Tag of the image that the service and the jobs are created with. Empty: Google's sample container, until the deploy workflow puts the first real image in."
  type        = string
  default     = ""
}
