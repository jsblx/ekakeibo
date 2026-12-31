# The settings of the app and its scripts, in Parameter Store under one path. The helper on the
# machine reads the whole path each time it starts a container.

locals {
  # Terraform makes these names with a placeholder; the owner puts the real value in afterwards
  # (aws ssm put-parameter --overwrite). The placeholder goes through the write-only argument:
  # Terraform writes it once and never reads the value back, so the real value never reaches the
  # state. (With "value" and ignore_changes, every refresh would copy the real value into the state.)
  owner_parameters = {
    DATABASE_URL         = "SecureString" # postgres://ekakeibo_app:SERVER_PASSWORD@HOST:5432/ekakeibo?sslmode=verify-full
    OWNER_DATABASE_URL   = "SecureString" # postgres://ekakeibo_owner:OWNER_PASSWORD@HOST:5432/ekakeibo?sslmode=verify-full
    OWNER_PASSWORD       = "SecureString"
    SERVER_PASSWORD      = "SecureString"
    GOOGLE_CLIENT_ID     = "String"
    GOOGLE_CLIENT_SECRET = "SecureString"
    PUBLIC_ORIGIN        = "String" # https://DOMAIN
  }

  # Terraform writes these itself, also write-only, because they hold the master password.
  admin_url = "postgres://${local.database_admin}:${ephemeral.random_password.master.result}@${aws_db_instance.main.endpoint}"
  terraform_parameters = {
    MASTER_PASSWORD        = ephemeral.random_password.master.result
    ADMIN_DATABASE_URL     = "${local.admin_url}/${local.database_name}?sslmode=verify-full"
    REHEARSAL_DATABASE_URL = "${local.admin_url}/postgres?sslmode=verify-full"
  }
}

resource "aws_ssm_parameter" "owner" {
  for_each = local.owner_parameters

  name             = "${local.parameter_path}/${each.key}"
  type             = each.value
  value_wo         = "PLACEHOLDER"
  value_wo_version = 1
}

resource "aws_ssm_parameter" "terraform" {
  for_each = toset(["MASTER_PASSWORD", "ADMIN_DATABASE_URL", "REHEARSAL_DATABASE_URL"])

  name             = "${local.parameter_path}/${each.key}"
  type             = "SecureString"
  value_wo         = local.terraform_parameters[each.key]
  value_wo_version = local.master_password_version
}
