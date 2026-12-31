locals {
  database_name  = "ekakeibo"
  database_admin = "ekakeibo_admin"

  # Raise by one to make and store a new master password at the next apply.
  master_password_version = 1
}

# Ephemeral: made anew at every run and never written to the plan or the state. It reaches AWS only
# through the write-only arguments below, and only when master_password_version changes.
# No special characters, so that it fits into a database address as it is.
ephemeral "random_password" "master" {
  length  = 40
  special = false
}

resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_db_parameter_group" "main" {
  name   = "${local.name}-postgres${var.postgresql_version}"
  family = "postgres${var.postgresql_version}"

  # Connections without TLS are refused.
  parameter {
    name  = "rds.force_ssl"
    value = "1"
  }
}

resource "aws_db_instance" "main" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = var.postgresql_version
  instance_class = var.database_size

  allocated_storage = 20
  storage_type      = "gp3"
  storage_encrypted = true

  db_name             = local.database_name
  username            = local.database_admin
  password_wo         = ephemeral.random_password.master.result
  password_wo_version = local.master_password_version

  # Private, in one zone: the zone of the machine.
  multi_az               = false
  availability_zone      = data.aws_availability_zones.available.names[0]
  publicly_accessible    = false
  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.database.id]
  parameter_group_name   = aws_db_parameter_group.main.name

  # Automated backups, which give restore to a point in time: 35 days is the most RDS keeps.
  backup_retention_period = 35

  deletion_protection       = true
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.name}-final"
}
