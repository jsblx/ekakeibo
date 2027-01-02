# The app: one Cloud Run service from the image, with its command unchanged
# (node build/server/main.js).

# The service's own account: it reads the server's secrets and nothing else.
resource "google_service_account" "server" {
  account_id   = "${local.name}-server"
  display_name = "ekakeibo: the Cloud Run service"

  depends_on = [google_project_service.apis]
}

resource "google_secret_manager_secret_iam_member" "server" {
  for_each = toset(local.server_secrets)

  secret_id = google_secret_manager_secret.settings[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.server.member
}

resource "google_cloud_run_v2_service" "app" {
  name     = local.name
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.server.email
    # The first generation starts faster from zero, and the server needs nothing of the second.
    execution_environment = "EXECUTION_ENVIRONMENT_GEN1"

    # No instance while nobody uses the app, and never more than one: inside the free allowance,
    # and few connections to the database. The rate limits are kept in the one instance's memory.
    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = local.image

      # Cloud Run sets PORT to this itself; it refuses PORT as a variable of our own.
      ports {
        container_port = 3000
      }

      resources {
        # One CPU is the least that may serve more than one request at a time, and the browser
        # asks several things at once. Paid only while a request is being answered (cpu_idle).
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
        cpu_idle          = true
        startup_cpu_boost = false
      }

      env {
        name  = "HOST"
        value = "0.0.0.0"
      }
      # Google's front end is the one proxy in front of the server.
      env {
        name  = "TRUSTED_PROXIES"
        value = "1"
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
        for_each = toset(setsubtract(local.server_secrets, [local.ca_secret]))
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
        name       = "ca"
        mount_path = local.ca_folder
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

  lifecycle {
    # The deploy workflow puts each new image in; Terraform must not put the old one back.
    ignore_changes = [
      template[0].containers[0].image,
      client,
      client_version,
    ]
  }

  depends_on = [
    google_secret_manager_secret_version.placeholder,
    google_secret_manager_secret_iam_member.server,
  ]
}

# The app is on the open internet: sign-in is the app's own (Google, listed accounts only).
resource "google_cloud_run_v2_service_iam_member" "public" {
  name     = google_cloud_run_v2_service.app.name
  location = google_cloud_run_v2_service.app.location
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# The app's own name. Cloud Run gets the certificate itself, once the name answers with the
# records of the app's own zone (dns.tf), which needs the one NS record in the domain's zone
# (added by pull request in the owner's repository cloud-foundations). The domain must first be verified as the owner's at Google (Search Console), for the
# account that runs terraform. Domain mapping is a Preview feature of Cloud Run.
resource "google_cloud_run_domain_mapping" "app" {
  name     = var.domain_name
  location = var.region

  metadata {
    namespace = var.project_id
  }

  spec {
    route_name = google_cloud_run_v2_service.app.name
  }
}
