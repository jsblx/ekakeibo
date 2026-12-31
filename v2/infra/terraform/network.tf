data "aws_availability_zones" "available" {
  state = "available"
}

resource "aws_vpc" "main" {
  cidr_block           = "10.0.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = { Name = local.name }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = local.name }
}

# The machine.
resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.0.0/24"
  availability_zone = data.aws_availability_zones.available.names[0]
  tags              = { Name = "${local.name}-public" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name}-public" }

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# The database: no route to the internet. RDS wants subnets in two zones even for one instance.
resource "aws_subnet" "private" {
  count             = 2
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.0.${10 + count.index}.0/24"
  availability_zone = data.aws_availability_zones.available.names[count.index]
  tags              = { Name = "${local.name}-private-${count.index}" }
}

# The machine: 80 and 443 from the internet, nothing else. No SSH: the owner and the deploy come
# through SSM, which the machine reaches outwards.
resource "aws_security_group" "machine" {
  name        = "${local.name}-machine"
  description = "The machine: HTTP and HTTPS in, everything out"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "machine_http" {
  security_group_id = aws_security_group.machine.id
  description       = "HTTP: certificate challenge and redirect to HTTPS"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
}

resource "aws_vpc_security_group_ingress_rule" "machine_https" {
  security_group_id = aws_security_group.machine.id
  description       = "HTTPS"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "machine_out" {
  security_group_id = aws_security_group.machine.id
  description       = "Out: SSM, the registry, Parameter Store, S3, logs, the certificate authority, Google"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# The database: 5432 from the machine only.
resource "aws_security_group" "database" {
  name        = "${local.name}-database"
  description = "The database: PostgreSQL from the machine only"
  vpc_id      = aws_vpc.main.id
}

resource "aws_vpc_security_group_ingress_rule" "database_from_machine" {
  security_group_id            = aws_security_group.database.id
  description                  = "PostgreSQL from the machine"
  referenced_security_group_id = aws_security_group.machine.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}
