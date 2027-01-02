output "project_id" {
  description = "The project, for the deploy workflow."
  value       = var.project_id
}

output "region" {
  description = "The region, for the deploy workflow."
  value       = var.region
}

output "workload_identity_provider" {
  description = "The provider the deploy workflow signs in through (workload_identity_provider of google-github-actions/auth)."
  value       = google_iam_workload_identity_pool_provider.github.name
}

output "deploy_service_account" {
  description = "The account the deploy workflow signs in as (service_account of google-github-actions/auth)."
  value       = google_service_account.deploy.email
}

output "registry_url" {
  description = "The image: push and pull as REGISTRY_URL:IMAGE_TAG."
  value       = local.registry_url
}

output "registry_host" {
  description = "The host that docker logs in to before a push."
  value       = "${var.region}-docker.pkg.dev"
}

output "service_name" {
  description = "The Cloud Run service of the app."
  value       = google_cloud_run_v2_service.app.name
}

output "job_names" {
  description = "The Cloud Run jobs, by command: migrate, backup, rehearse, and owner for restore, roles and people."
  value       = { for key, job in google_cloud_run_v2_job.job : key => job.name }
}

output "service_url" {
  description = "Cloud Run's own address of the service, to try it before the domain answers."
  value       = google_cloud_run_v2_service.app.uri
}

output "public_origin" {
  description = "The value of the secret PUBLIC_ORIGIN."
  value       = "https://${var.domain_name}"
}

output "dump_bucket" {
  description = "The bucket of the plain dumps, under dumps/."
  value       = google_storage_bucket.dumps.name
}

output "secret_names" {
  description = "The names in Secret Manager that the owner puts values in."
  value       = sort(keys(google_secret_manager_secret.settings))
}

output "dns_zone" {
  description = "The Cloud DNS zone of the app: its own name and everything under it."
  value       = google_dns_managed_zone.app.name
}

output "name_servers" {
  description = "The name servers of the app's zone. They go, once, into one NS record for the app's name in the zone of the domain itself: by a pull request in the owner's repository cloud-foundations (gcp/foundation/dns_records.tf), not in a console."
  value       = google_dns_managed_zone.app.name_servers
}

output "dns_service_account" {
  description = "The account for anything automated that changes DNS: roles/dns.admin on the app's zone only."
  value       = google_service_account.dns.email
}

output "domain_mapping_records" {
  description = "What Cloud Run says the name of the app must point at. Nothing to add by hand: the app's zone holds the A and AAAA records (dns.tf). For comparing only."
  value       = google_cloud_run_domain_mapping.app.status[0].resource_records
}
