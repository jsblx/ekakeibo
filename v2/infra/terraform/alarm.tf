# Route 53 asks the health URL from several places; the alarm mails when it stops answering 200,
# and again when it is back.
resource "aws_route53_health_check" "app" {
  type              = "HTTPS"
  fqdn              = var.domain_name
  port              = 443
  resource_path     = "/api/health"
  request_interval  = 30
  failure_threshold = 3
  tags              = { Name = local.name }
}

resource "aws_sns_topic" "alarm" {
  provider = aws.us_east_1
  name     = "${local.name}-health"
}

# AWS mails a confirmation link to the address; nothing arrives until it is clicked.
resource "aws_sns_topic_subscription" "alarm_email" {
  provider  = aws.us_east_1
  topic_arn = aws_sns_topic.alarm.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "health" {
  provider            = aws.us_east_1
  alarm_name          = "${local.name}-health"
  alarm_description   = "https://${var.domain_name}/api/health does not answer 200."
  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  dimensions          = { HealthCheckId = aws_route53_health_check.app.id }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 3
  comparison_operator = "LessThanThreshold"
  threshold           = 1
  treat_missing_data  = "breaching"
  alarm_actions       = [aws_sns_topic.alarm.arn]
  ok_actions          = [aws_sns_topic.alarm.arn]
}

# Only if the zone of the domain is at Route 53.
resource "aws_route53_record" "app" {
  count   = var.hosted_zone_id != "" ? 1 : 0
  zone_id = var.hosted_zone_id
  name    = var.domain_name
  type    = "A"
  ttl     = 300
  records = [aws_eip.machine.public_ip]
}
