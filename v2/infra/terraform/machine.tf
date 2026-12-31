# The newest Amazon Linux 2023 for ARM. It comes with the SSM agent and the AWS command line.
data "aws_ssm_parameter" "ami" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

locals {
  caddy_run = join(" ", [
    "docker run --detach --name caddy --restart unless-stopped --network host",
    "--volume /etc/caddy/Caddyfile:/etc/caddy/Caddyfile:ro --volume caddy_data:/data --volume caddy_config:/config",
    "--log-driver awslogs --log-opt awslogs-region=${var.region}",
    "--log-opt awslogs-group=${aws_cloudwatch_log_group.caddy.name} --log-opt awslogs-stream=caddy",
    "caddy:2",
  ])

  # First boot only (cloud-init). YAML is a superset of JSON, so the file is written as JSON.
  cloud_init = {
    write_files = [
      {
        path        = "/usr/local/bin/ekakeibo"
        permissions = "0755"
        encoding    = "b64"
        content     = base64encode(file("${path.module}/files/ekakeibo.sh"))
      },
      {
        path        = "/etc/ekakeibo/config"
        permissions = "0644"
        content     = <<-EOT
          REGION=${var.region}
          PARAMETER_PATH=${local.parameter_path}
          REPOSITORY_URL=${aws_ecr_repository.app.repository_url}
          BUCKET=${aws_s3_bucket.dumps.bucket}
          APP_LOG_GROUP=${aws_cloudwatch_log_group.app.name}
        EOT
      },
      {
        # Caddy gets and renews the certificate for the domain by itself, once DNS points here.
        path        = "/etc/caddy/Caddyfile"
        permissions = "0644"
        content     = <<-EOT
          ${var.domain_name} {
          	reverse_proxy 127.0.0.1:3000
          }
        EOT
      },
      {
        path        = "/etc/systemd/system/ekakeibo-backup.service"
        permissions = "0644"
        content     = <<-EOT
          [Unit]
          Description=Weekly plain dump of the ekakeibo database to S3
          After=docker.service
          Requires=docker.service

          [Service]
          Type=oneshot
          ExecStart=/usr/local/bin/ekakeibo backup
        EOT
      },
      {
        path        = "/etc/systemd/system/ekakeibo-backup.timer"
        permissions = "0644"
        content     = <<-EOT
          [Unit]
          Description=Weekly plain dump of the ekakeibo database to S3

          [Timer]
          OnCalendar=Sun 18:00 UTC
          Persistent=true

          [Install]
          WantedBy=timers.target
        EOT
      },
    ]
    runcmd = [
      "dnf install -y docker jq",
      "systemctl enable --now docker",
      "install -d -m 0700 /var/lib/ekakeibo",
      # The scripts in the image may not run as root: they write the dump here.
      "install -d -m 0777 /var/lib/ekakeibo/dumps",
      "curl -sSf -o /etc/ekakeibo/rds-ca.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem",
      local.caddy_run,
      "systemctl daemon-reload",
      "systemctl enable --now ekakeibo-backup.timer",
    ]
  }
}

resource "aws_instance" "machine" {
  ami                    = data.aws_ssm_parameter.ami.insecure_value
  instance_type          = var.machine_size
  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.machine.id]
  iam_instance_profile   = aws_iam_instance_profile.machine.name

  # Internet from the first second, for the first-boot setup; the Elastic IP takes over afterwards.
  associate_public_ip_address = true

  user_data = "#cloud-config\n${jsonencode(local.cloud_init)}"
  tags      = { Name = local.name }

  # No key pair: there is no SSH.

  root_block_device {
    volume_type = "gp3"
    volume_size = 20
    encrypted   = true
  }

  lifecycle {
    # A newer image of the operating system must not replace the machine at the next apply.
    # The setup runs at first boot only: after changing it, replace the machine on purpose
    # (terraform apply -replace=aws_instance.machine) and start the app again.
    ignore_changes = [ami, user_data]
  }
}

resource "aws_eip" "machine" {
  domain   = "vpc"
  instance = aws_instance.machine.id
  tags     = { Name = local.name }
}

# What the machine may do.
resource "aws_iam_role" "machine" {
  name = "${local.name}-machine"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}

resource "aws_iam_instance_profile" "machine" {
  name = "${local.name}-machine"
  role = aws_iam_role.machine.name
}

# Session Manager and Run Command.
resource "aws_iam_role_policy_attachment" "machine_ssm" {
  role       = aws_iam_role.machine.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "machine" {
  name = "ekakeibo"
  role = aws_iam_role.machine.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "RegistryLogin"
        Effect   = "Allow"
        Action   = "ecr:GetAuthorizationToken"
        Resource = "*"
      },
      {
        Sid      = "PullTheImage"
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"]
        Resource = aws_ecr_repository.app.arn
      },
      {
        # SecureString values are encrypted with the account's default key for Parameter Store,
        # which needs no further right.
        Sid      = "ReadTheParameters"
        Effect   = "Allow"
        Action   = "ssm:GetParametersByPath"
        Resource = "arn:aws:ssm:${var.region}:${data.aws_caller_identity.current.account_id}:parameter${local.parameter_path}"
      },
      {
        Sid      = "Dumps"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = "${aws_s3_bucket.dumps.arn}/*"
      },
      {
        Sid      = "ListDumps"
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = aws_s3_bucket.dumps.arn
      },
      {
        Sid      = "WriteLogs"
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = ["${aws_cloudwatch_log_group.app.arn}:*", "${aws_cloudwatch_log_group.caddy.arn}:*"]
      },
    ]
  })
}

data "aws_caller_identity" "current" {}

# The one command the deploy workflow may send to the machine: the helper with its arguments.
# The pattern keeps shell characters out, so the arguments cannot become another command.
resource "aws_ssm_document" "helper" {
  name            = local.name
  document_type   = "Command"
  document_format = "JSON"

  content = jsonencode({
    schemaVersion = "2.2"
    description   = "Runs /usr/local/bin/ekakeibo with the given arguments."
    parameters = {
      arguments = {
        type           = "String"
        description    = "For example: start IMAGE_TAG"
        allowedPattern = "^[A-Za-z0-9 ._:/=@+,-]+$"
      }
    }
    mainSteps = [{
      action = "aws:runShellScript"
      name   = "helper"
      inputs = {
        timeoutSeconds = "3600"
        runCommand     = ["/usr/local/bin/ekakeibo {{ arguments }}"]
      }
    }]
  })
}
