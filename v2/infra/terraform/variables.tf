variable "region" {
  description = "AWS region of everything except the health alarm."
  type        = string
}

variable "domain_name" {
  description = "The name the app is reached at, without https://, such as money.example.com."
  type        = string
}

variable "machine_size" {
  description = "EC2 instance type of the one machine. Must be ARM (Graviton)."
  type        = string
  default     = "t4g.small"
}

variable "database_size" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "postgresql_version" {
  description = "PostgreSQL major version of RDS."
  type        = string
  default     = "18" # Change to "17" if AWS refuses 18 at the micro size. That is the whole fallback.
}

variable "github_repository" {
  description = "The one GitHub repository whose deploy workflow may assume the deploy role, as OWNER/NAME."
  type        = string
}

variable "alarm_email" {
  description = "Where the health alarm sends e-mail. AWS mails a confirmation link to it once."
  type        = string
}

variable "hosted_zone_id" {
  description = "Route 53 hosted zone of the domain. Empty: no DNS record is made, and the output \"address\" is for your DNS host."
  type        = string
  default     = ""
}
