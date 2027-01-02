variable "project_id" {
  description = "The id (not the name or the number) of the GCP project that holds everything."
  type        = string
}

variable "region" {
  description = "GCP region of everything. Cloud Run's and Cloud Storage's free allowances count only in us-west1, us-central1 and us-east1."
  type        = string
  default     = "us-west1"
}

variable "github_repository" {
  description = "The one GitHub repository whose deploy workflow may sign in as the deploy service account, as OWNER/NAME."
  type        = string
}

variable "domain_name" {
  description = "The name the app is reached at, without https:// and without a dot at the end: a subdomain such as money.example.com, never the bare domain. The app gets a DNS zone of its own for this name and everything under it."
  type        = string
}

variable "extra_names" {
  description = "More names under domain_name, by their first part: preview makes preview.DOMAIN_NAME. Each with the type of the record and what it holds, as Cloud DNS writes it (a name ends in a dot)."
  type = map(object({
    type    = string
    rrdatas = list(string)
    ttl     = optional(number, 300)
  }))
  default = {}
}

variable "image_tag" {
  description = "Tag of the image that the service and the jobs are created with. Empty: Google's sample container, until the deploy workflow puts the first real image in."
  type        = string
  default     = ""
}
