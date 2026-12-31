# The weekly plain dumps, and the one before each deploy.
resource "aws_s3_bucket" "dumps" {
  # AWS adds a random ending, so no account number or made-up unique name is needed in git.
  bucket_prefix = "ekakeibo-dumps-"
}

resource "aws_s3_bucket_public_access_block" "dumps" {
  bucket                  = aws_s3_bucket.dumps.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "dumps" {
  bucket = aws_s3_bucket.dumps.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# The image of the app. Old images stay, so that any earlier one can be started again.
resource "aws_ecr_repository" "app" {
  name = "ekakeibo"
}

# Container and Caddy logs.
resource "aws_cloudwatch_log_group" "app" {
  name              = "${local.parameter_path}/app"
  retention_in_days = 90
}

resource "aws_cloudwatch_log_group" "caddy" {
  name              = "${local.parameter_path}/caddy"
  retention_in_days = 90
}
