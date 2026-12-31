output "region" {
  description = "The region, for the deploy workflow."
  value       = var.region
}

output "deploy_role_arn" {
  description = "The role the deploy workflow assumes (role-to-assume)."
  value       = aws_iam_role.deploy.arn
}

output "registry_url" {
  description = "The image repository: push and pull as REGISTRY_URL:IMAGE_TAG."
  value       = aws_ecr_repository.app.repository_url
}

output "instance_id" {
  description = "The machine, for SSM Session Manager and Run Command."
  value       = aws_instance.machine.id
}

output "helper_document" {
  description = "The SSM document that runs the helper: send-command --document-name THIS --parameters arguments=\"start IMAGE_TAG\"."
  value       = aws_ssm_document.helper.name
}

output "dump_bucket" {
  description = "The bucket of the plain dumps, under dumps/."
  value       = aws_s3_bucket.dumps.bucket
}

output "parameter_path" {
  description = "The path of the settings in Parameter Store."
  value       = local.parameter_path
}

output "address" {
  description = "The fixed public address of the machine."
  value       = aws_eip.machine.public_ip
}

output "dns" {
  description = "What to do about DNS."
  value = (var.hosted_zone_id != ""
    ? "Route 53 has the record: ${var.domain_name} A ${aws_eip.machine.public_ip}"
  : "At your DNS host, add: ${var.domain_name} A ${aws_eip.machine.public_ip}")
}

output "public_origin" {
  description = "The value of the parameter PUBLIC_ORIGIN."
  value       = "https://${var.domain_name}"
}

output "database_host" {
  description = "HOST:PORT of the database, for the addresses in DATABASE_URL and OWNER_DATABASE_URL. Reachable from the machine only."
  value       = aws_db_instance.main.endpoint
}

output "log_groups" {
  description = "CloudWatch log groups of the app container and of Caddy."
  value       = [aws_cloudwatch_log_group.app.name, aws_cloudwatch_log_group.caddy.name]
}

output "alarm_topic_arn" {
  description = "The SNS topic of the health alarm (in us-east-1)."
  value       = aws_sns_topic.alarm.arn
}
