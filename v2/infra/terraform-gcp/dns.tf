# DNS, the lower of two levels. The zone of the domain itself (example.com) is in Cloud DNS and is
# managed by the owner's separate private repository cloud-foundations, with Terraform and a
# pipeline: a record there changes by pull request. Nothing here reads or changes that zone. This
# is the app's own zone: the name of the app (var.domain_name) and everything under it. It answers
# only once its name servers (output "name_servers") are one NS record for the app's name in the
# domain's zone: added once, after the first apply here, by a pull request in cloud-foundations
# (its file gcp/foundation/dns_records.tf), not in a console.
resource "google_dns_managed_zone" "app" {
  name        = "${local.name}-app"
  dns_name    = "${var.domain_name}."
  description = "ekakeibo: the name of the app and everything under it"

  depends_on = [google_project_service.apis]
}

locals {
  # The addresses of Google's front end for Cloud Run domain mappings, as Cloud Run's page on
  # mapping a domain lists them. The name of the app is the top of this zone, where DNS allows no
  # CNAME (to ghs.googlehosted.com), so it gets these instead. Compare with the output
  # "domain_mapping_records" after the first apply.
  mapping_addresses = {
    A = [
      "216.239.32.21",
      "216.239.34.21",
      "216.239.36.21",
      "216.239.38.21",
    ]
    AAAA = [
      "2001:4860:4802:32::15",
      "2001:4860:4802:34::15",
      "2001:4860:4802:36::15",
      "2001:4860:4802:38::15",
    ]
  }
}

# What the domain mapping (service.tf) needs: the name of the app points at Google's front end.
resource "google_dns_record_set" "app" {
  for_each = local.mapping_addresses

  managed_zone = google_dns_managed_zone.app.name
  name         = google_dns_managed_zone.app.dns_name
  type         = each.key
  ttl          = 300
  rrdatas      = each.value
}

# More names under the app's own: a preview, an api.
resource "google_dns_record_set" "extra" {
  for_each = var.extra_names

  managed_zone = google_dns_managed_zone.app.name
  name         = "${each.key}.${google_dns_managed_zone.app.dns_name}"
  type         = each.value.type
  ttl          = each.value.ttl
  rrdatas      = each.value.rrdatas
}

# The account for anything automated that changes DNS (Terraform run by a task, or a task). It
# has no key and nobody may act as it until the owner says who. Its one right: roles/dns.admin on
# this one managed zone, not on the project. So it can read and change the records of this zone
# (and the zone itself), and cannot see, make or change any other zone, least of all the domain's.
# The domain's zone has its own automated account, the pipeline of cloud-foundations; it is not
# made here and gets no right here.
resource "google_service_account" "dns" {
  account_id   = "${local.name}-dns"
  display_name = "ekakeibo: changes the app's own DNS zone"

  depends_on = [google_project_service.apis]
}

resource "google_dns_managed_zone_iam_member" "dns" {
  managed_zone = google_dns_managed_zone.app.name
  role         = "roles/dns.admin"
  member       = google_service_account.dns.member
}
