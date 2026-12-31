# AWS runbook

For the owner. From an empty AWS account
to v2 running behind Google sign-in.
Top to bottom, one step at a time.

**Nothing here was ever run on AWS.**
There was no account. A step marked
**(not tried)** was never run by anybody.
Where a printed line is given for such a
step, it is what the command should
print, not what somebody saw.

Words in CAPITALS are placeholders.
The real values stay on your computer
and at AWS, never in git or a chat:
this repository is public.

What is built, and where:

- Terraform: `v2/infra/terraform`
  (its `README.md` explains each file)
- The image: `v2/Dockerfile`
- The deploy: `.github/workflows/v2-deploy.yml`
- The helper on the machine: `ekakeibo`
  (`v2/infra/terraform/files/ekakeibo.sh`)

## A. On your computer

- [ ] **1. Tools.** (not tried)
  Terraform 1.11 or later, the AWS CLI
  version 2, its Session Manager plugin,
  and GitHub's `gh`.

  ```bash
  terraform version
  aws --version
  session-manager-plugin --version
  gh --version
  ```

  Prints: `Terraform v1.11` or higher,
  `aws-cli/2.` and two more version lines.
  It must be version 2 of the AWS CLI:
  version 1 treats a value that starts
  with `https://` as a file to fetch.

## B. Create by hand first

- [ ] **2. The AWS account.** (not tried)
  Create it at aws.amazon.com. Turn on
  two-step sign-in for the root user.
  Sign the AWS CLI in as an administrator
  (`aws login`, or `aws configure` with
  an access key). Then:

  ```bash
  aws sts get-caller-identity \
    --query Account --output text
  ```

  Prints: 12 digits, your account number.
  Keep it out of git.

- [ ] **3. The region.** (not tried)
  Pick one and keep it. The prices in
  part K are those of `us-east-1`.
  In every new terminal:

  ```bash
  export AWS_REGION=us-east-1
  ```

  Prints: nothing.

- [ ] **4. The state bucket.** (not tried)
  Terraform does not make its own.
  Choose a name nobody else has.
  In `us-east-1`:

  ```bash
  aws s3api create-bucket \
    --bucket YOUR-STATE-BUCKET
  ```

  In any other region:

  ```bash
  aws s3api create-bucket \
    --bucket YOUR-STATE-BUCKET \
    --create-bucket-configuration \
    LocationConstraint=$AWS_REGION
  ```

  Prints: `"Location"` with the name of
  the bucket in it.

- [ ] **5. The domain.** (not tried)
  You need a name for the app, such as
  `money.example.com`.

  - Zone at Route 53: note its zone ID
    (Route 53, Hosted zones). Terraform
    makes the record.
  - Zone elsewhere: nothing now. You add
    one A record in step 12.

- [ ] **6. The Google OAuth client.**
  (not tried) Follow
  [google-sign-in.md](google-sign-in.md),
  steps 1 to 3. The redirect URI is
  `https://YOUR-DOMAIN/api/sign-in/google/callback`,
  letter for letter. Keep the client ID
  and the client secret in your password
  manager until step 14.

- [ ] **7. The GitHub environment.**
  (not tried) In the repository on
  GitHub: Settings, Environments,
  New environment.

  - Name: `production`, exactly.
  - Required reviewers: on, and add
    yourself. Save.

  Its six variables come from Terraform:
  step 13.

## C. Terraform

All of part C runs in
`v2/infra/terraform`.

- [ ] **8. Fill in the two files.**
  (not tried)

  ```bash
  cd v2/infra/terraform
  cp backend.hcl.example backend.hcl
  cp terraform.tfvars.example terraform.tfvars
  ```

  Prints: nothing. Then edit both:

  - `backend.hcl`: the bucket of step 4
    and your region.
  - `terraform.tfvars`: `region`,
    `domain_name`, `github_repository`
    (`OWNER/NAME`), `alarm_email`, and
    `hosted_zone_id` if step 5 gave one.

  Check that git ignores both:

  ```bash
  git status --short .
  ```

  Prints: nothing.

- [ ] **9. Init.** (not tried with the
  bucket; tried without it)

  ```bash
  terraform init -backend-config=backend.hcl
  ```

  Prints: `Terraform has been
  successfully initialized!`

- [ ] **10. Is PostgreSQL 18 offered at
  the micro size?** (not tried)

  ```bash
  aws rds describe-orderable-db-instance-options \
    --engine postgres \
    --db-instance-class db.t4g.micro \
    --query 'OrderableDBInstanceOptions[].EngineVersion' \
    --output text
  ```

  Prints: the versions AWS offers at
  that size. If one starts with `18`,
  go on. If none does, do the one-line
  change now: in `terraform.tfvars`

  ```
  postgresql_version = "17"
  ```

  The database tests pass on both
  ([postgresql-17.md](postgresql-17.md)).

- [ ] **11. Plan.** (not tried)

  ```bash
  terraform plan
  ```

  Prints at the end: `Plan: 46 to add,
  0 to change, 0 to destroy.` (47 with
  a zone ID; counted by reading the
  files, not from a real plan.) Nothing
  to change or destroy the first time.

- [ ] **12. Apply.** (not tried)

  ```bash
  terraform apply
  ```

  Type `yes`. The database takes about
  ten minutes. Prints at the end:
  `Apply complete! Resources: 46 added`
  and the outputs.

  - **If AWS refuses 18** (the error
    names `db.t4g.micro` and the
    version): make the one-line change
    of step 10 and apply again.
  - **If it stops at the GitHub OIDC
    provider** because the account has
    one: see "Not tried" in
    `v2/infra/terraform/README.md`.
  - **The mail from AWS:** click
    "Confirm subscription", or the
    health alarm never reaches you.
    Until the first deploy the alarm
    says the app is down. That is true.
  - **DNS:**

    ```bash
    terraform output dns
    ```

    Prints: either that Route 53 has
    the record, or the A record to add
    at your DNS host. Add it now.

- [ ] **13. The six variables at
  GitHub.** (not tried) They are names,
  not secrets.

  ```bash
  for n in region deploy_role_arn registry_url \
    instance_id helper_document public_origin; do
    gh variable set "$(echo $n | tr a-z A-Z)" \
      --env production \
      --body "$(terraform output -raw $n)"
  done
  ```

  Prints: six lines,
  `✓ Created variable REGION for …`
  and so on.

## D. The secret values

Terraform made the ten names under
`/ekakeibo/production` in Parameter
Store. Three it filled itself (the
master password of the database and the
two addresses that hold it): nothing to
do. Seven hold `PLACEHOLDER` and are
yours.

You type each value at a hidden prompt
in your own terminal. Nothing shows on
screen, and the shell history keeps
only `"$V"`.

- [ ] **14. Set the seven.** (on AWS:
  not tried. The prompt and the
  addresses: tried in zsh and bash with
  a stand-in for `aws`.) Still in
  `v2/infra/terraform`.

  First the two helpers:

  ```bash
  secret() { printf '%s: ' "$1"; read -rs V; echo; }
  put() { aws ssm put-parameter \
    --name "/ekakeibo/production/$1" \
    --type "$2" --overwrite --value "$3" \
    --query Version --output text; }
  ```

  Prints: nothing.

  Google, from step 6. Paste at each
  prompt, then Enter:

  ```bash
  secret GOOGLE_CLIENT_ID
  put GOOGLE_CLIENT_ID String "$V"
  secret GOOGLE_CLIENT_SECRET
  put GOOGLE_CLIENT_SECRET SecureString "$V"
  ```

  Prints: `2` after each `put`.

  The public address, which is no
  secret:

  ```bash
  put PUBLIC_ORIGIN String \
    "$(terraform output -raw public_origin)"
  ```

  Prints: `2`.

  The two database passwords. Make two
  new ones in your password manager,
  **letters and digits only** (they go
  into an address), 30 or more long:

  ```bash
  DB=$(terraform output -raw database_host)
  secret OWNER_PASSWORD
  put OWNER_PASSWORD SecureString "$V"
  put OWNER_DATABASE_URL SecureString \
    "postgres://ekakeibo_owner:$V@$DB/ekakeibo?sslmode=verify-full"
  secret SERVER_PASSWORD
  put SERVER_PASSWORD SecureString "$V"
  put DATABASE_URL SecureString \
    "postgres://ekakeibo_app:$V@$DB/ekakeibo?sslmode=verify-full"
  unset V
  ```

  Prints: `2` after each `put`, four
  times.

- [ ] **15. Check the names, not the
  values.** (not tried)

  ```bash
  aws ssm get-parameters-by-path \
    --path /ekakeibo/production \
    --query 'Parameters[].[Name,Version]' \
    --output text
  ```

  Prints: ten names. The seven of
  step 14 with `2`, the other three
  with `1`.

  To change a value later: the same
  `secret` and `put`, then start the
  app again (step 24 or
  `sudo ekakeibo start HASH`).

## E. The first image

- [ ] **16. Build and push.** (not
  tried) The workflow file must be on
  `main`. The image is built on GitHub,
  not on your computer.

  ```bash
  gh workflow run v2-deploy.yml \
    --ref main -f action='image only'
  ```

  Prints: `✓ Created workflow_dispatch
  event for v2-deploy.yml at main`.

- [ ] **17. Approve it.** (not tried)
  GitHub, Actions, the run `v2-deploy`,
  Review deployments, tick `production`,
  Approve and deploy. Works on a phone.
  The step "Build and push the image"
  ends with `Pushed the image HASH.`

  HASH is the commit of `main`, all 40
  characters. Write it down:

  ```bash
  git rev-parse origin/main
  ```

## F. On the machine: roles and people

There is no SSH. You reach the machine
through Session Manager.

- [ ] **18. Open a shell.** (not tried)

  ```bash
  aws ssm start-session \
    --target "$(terraform output -raw instance_id)"
  ```

  Prints: `Starting session with
  SessionId: …` and a prompt. Or in the
  AWS console: Systems Manager, Session
  Manager, Start session.

  Steps 19 to 22 are typed there.

- [ ] **19. The roles.** (not tried)

  ```bash
  sudo ekakeibo run HASH \
    node scripts/production-roles.ts
  ```

  Prints: `Roles are ready:
  ekakeibo_owner for migrations,
  ekakeibo_app for the server.`

  It takes the admin address and the
  two passwords from Parameter Store.
  That the RDS master user may grant
  the membership it needs: not
  verified. See
  [production-roles.md](production-roles.md).

- [ ] **20. The first migration.**
  (not tried)

  ```bash
  sudo ekakeibo run HASH \
    node scripts/migrate.ts
  ```

  Prints: `Applied 0001_…` with every
  migration up to `0495`.

- [ ] **21. Allow the two people.**
  (not tried) Their Google addresses:

  ```bash
  sudo ekakeibo run HASH \
    node scripts/people.ts allow PERSON-ONE@example.com
  sudo ekakeibo run HASH \
    node scripts/people.ts allow PERSON-TWO@example.com
  ```

  Prints, each time: `… may sign in.`

- [ ] **22. See the list.** (not tried)

  ```bash
  sudo ekakeibo run HASH \
    node scripts/people.ts
  ```

  Prints: the two addresses, each with
  `(0 open sessions)`. Then `exit`.

## G. The first deploy

- [ ] **23. Before you start.**

  - The three suites are green on HASH
    in the Actions tab: `V2 Lint, Types
    & Unit Tests`, `V2 Database Tests`,
    `V2 Playwright Tests`. The workflow
    checks this itself and refuses
    otherwise.
  - The DNS record of step 12 answers:

    ```bash
    dig +short YOUR-DOMAIN
    ```

    Prints: the address of
    `terraform output address`.

- [ ] **24. Deploy.** (not tried)

  ```bash
  gh workflow run v2-deploy.yml \
    --ref main -f action=deploy
  ```

  Approve as in step 17. In order it:
  checks the suites, builds the image,
  takes a backup, rehearses the pending
  migrations on a restored copy inside
  AWS, migrates, starts the image, asks
  the health URL. It stops at the first
  failure. The last step prints:
  `Healthy: commit HASH, migration 0495.`

- [ ] **25. Check it yourself.**
  (not tried)

  ```bash
  curl -s https://YOUR-DOMAIN/api/health
  ```

  Prints: `"server":"ok"`,
  `"database":"ok"`, the commit and
  `"migration":"0495"`.

  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' \
    https://YOUR-DOMAIN/api/accounts
  ```

  Prints: `401`.

- [ ] **26. Sign in with Google**, both
  of you, in the browser and in the
  installed app. (not tried: the real
  Google was never used. See "Not
  tested yet" in
  [google-sign-in.md](google-sign-in.md).)

  Then go on with
  [go-live.md](go-live.md): the dress
  rehearsal on made-up data, and the
  real data last.

**Every later deploy** is step 23 and
step 24 on the new commit.

## H. Restore from a dump

A plain dump goes to the bucket every
Sunday at 18:00 UTC and before every
deploy. This loads one into a new,
empty database on the same instance.
Entries made after the dump are not in
it. All of part H: (not tried).

- [ ] **27. On the machine** (step 18):
  find the dump and fetch it.

  ```bash
  . /etc/ekakeibo/config
  aws s3 ls "s3://$BUCKET/dumps/"
  ```

  Prints: one line for each dump,
  `ekakeibo-DATE.sql`. Take one as FILE:

  ```bash
  sudo aws s3 cp "s3://$BUCKET/dumps/FILE" \
    /var/lib/ekakeibo/dumps/FILE
  ```

  Prints: `download: …`

- [ ] **28. The image that runs:**

  ```bash
  sudo ekakeibo status
  ```

  Prints: `Tag: HASH` and the
  containers.

- [ ] **29. An empty database:**

  ```bash
  sudo ekakeibo run HASH bash -c \
    'psql "$REHEARSAL_DATABASE_URL" -c "create database ekakeibo_restored"'
  ```

  Prints: `CREATE DATABASE`.

- [ ] **30. Load the dump into it:**

  ```bash
  sudo ekakeibo run HASH bash -c \
    'ADMIN_DATABASE_URL="${REHEARSAL_DATABASE_URL%/postgres?*}/ekakeibo_restored?sslmode=verify-full" node scripts/restore.ts /dumps/FILE'
  ```

  Prints: `Loaded /dumps/FILE: highest
  migration 0495. ekakeibo_owner owns
  everything.`

- [ ] **31. Look:**

  ```bash
  sudo ekakeibo run HASH bash -c \
    'psql "${REHEARSAL_DATABASE_URL%/postgres?*}/ekakeibo_restored?sslmode=verify-full" -c "select count(*) from ekakeibo.transactions"'
  ```

  Prints: a count.

- [ ] **32a. It was a drill:** drop it.

  ```bash
  sudo ekakeibo run HASH bash -c \
    'psql "$REHEARSAL_DATABASE_URL" -c "drop database ekakeibo_restored"'
  sudo rm /var/lib/ekakeibo/dumps/FILE
  ```

  Prints: `DROP DATABASE`.

- [ ] **32b. It is for real:** point the
  app at it. On your computer, values
  never shown:

  ```bash
  for n in DATABASE_URL OWNER_DATABASE_URL; do
    V=$(aws ssm get-parameter --with-decryption \
      --name /ekakeibo/production/$n \
      --query Parameter.Value --output text)
    aws ssm put-parameter --overwrite \
      --name /ekakeibo/production/$n \
      --type SecureString \
      --value "$(printf %s "$V" | sed 's|/ekakeibo?|/ekakeibo_restored?|')" \
      --query Version --output text
  done; unset V
  ```

  Prints: two numbers. Then on the
  machine `sudo ekakeibo start HASH`
  (prints `Started …`), then step 25.

  The admin address that Terraform
  wrote still names the old database
  `ekakeibo`. The deploy does not use
  it; the roles script would.

## I. Restore to a point in time

RDS keeps 35 days and can restore to
any minute of them. A restore makes a
**new instance** and leaves the old one
as it is. All of part I: (not tried).
On your computer.

- [ ] **33. The firewall group and the
  latest minute:**

  ```bash
  SG=$(aws ec2 describe-security-groups \
    --filters Name=group-name,Values=ekakeibo-production-database \
    --query 'SecurityGroups[0].GroupId' --output text)
  aws rds describe-db-instances \
    --db-instance-identifier ekakeibo-production \
    --query 'DBInstances[0].[LatestRestorableTime,DBParameterGroups[0].DBParameterGroupName]' \
    --output text
  ```

  Prints: a time in UTC, and the
  parameter group, `ekakeibo-production-postgres18`
  (or `…17`).

- [ ] **34. Restore.** TIME is in UTC,
  like `2027-01-31T12:00:00Z`.
  PARAMETER_GROUP is the group name
  that step 33 printed:

  ```bash
  aws rds restore-db-instance-to-point-in-time \
    --source-db-instance-identifier ekakeibo-production \
    --target-db-instance-identifier ekakeibo-restored \
    --restore-time TIME \
    --db-subnet-group-name ekakeibo-production \
    --vpc-security-group-ids "$SG" \
    --db-parameter-group-name PARAMETER_GROUP \
    --no-publicly-accessible \
    --query DBInstance.DBInstanceStatus --output text
  ```

  Prints: `creating`. Then wait:

  ```bash
  aws rds wait db-instance-available \
    --db-instance-identifier ekakeibo-restored
  ```

  Prints: nothing, after some minutes.

- [ ] **35. Its address:**

  ```bash
  aws rds describe-db-instances \
    --db-instance-identifier ekakeibo-restored \
    --query 'DBInstances[0].Endpoint.Address' --output text
  ```

  Prints: NEW-HOST, ending in
  `.rds.amazonaws.com`.

- [ ] **36. Look**, on the machine
  (step 18):

  ```bash
  sudo ekakeibo run HASH bash -c \
    'psql "${OWNER_DATABASE_URL/@*:5432/@NEW-HOST:5432}" -c "select count(*) from ekakeibo.transactions"'
  ```

  Prints: a count. That the roles and
  their passwords come back with the
  instance: not verified. If the login
  is refused, that is the answer; then
  the roles script must run against
  the new instance.

- [ ] **37a. It was a drill:** delete
  the new instance.

  ```bash
  aws rds delete-db-instance \
    --db-instance-identifier ekakeibo-restored \
    --skip-final-snapshot \
    --query DBInstance.DBInstanceStatus --output text
  ```

  Prints: `deleting`.

- [ ] **37b. It is for real:** point the
  four addresses at NEW-HOST. OLD-HOST
  is `terraform output -raw database_host`
  without `:5432`.

  ```bash
  for n in DATABASE_URL OWNER_DATABASE_URL \
    ADMIN_DATABASE_URL REHEARSAL_DATABASE_URL; do
    V=$(aws ssm get-parameter --with-decryption \
      --name /ekakeibo/production/$n \
      --query Parameter.Value --output text)
    aws ssm put-parameter --overwrite \
      --name /ekakeibo/production/$n \
      --type SecureString \
      --value "$(printf %s "$V" | sed 's|OLD-HOST|NEW-HOST|')" \
      --query Version --output text
  done; unset V
  ```

  Prints: four numbers. Then on the
  machine `sudo ekakeibo start HASH`,
  then step 25.

  Terraform still describes the old
  instance. Moving it to the new one is
  not written and not tried: do not run
  `terraform apply` until that is
  settled.

## J. Rollback

Any earlier image can be started again.
No migration is undone: a rollback fits
when the old version still works with
the tables as they are. All of part J:
(not tried).

- [ ] **38. Which images there are:**

  ```bash
  aws ecr describe-images \
    --repository-name ekakeibo \
    --query 'sort_by(imageDetails,&imagePushedAt)[].[imagePushedAt,imageTags[0]]' \
    --output text
  ```

  Prints: a time and a tag for each
  image, the oldest first. The tag is
  the commit.

- [ ] **39. Start the earlier one:**

  ```bash
  gh workflow run v2-deploy.yml --ref main \
    -f action=rollback -f image_tag=EARLIER-HASH
  ```

  Approve as in step 17. The last step
  prints: `Healthy: commit EARLIER-HASH.`

- [ ] **40. If GitHub is down:** on the
  machine (step 18),

  ```bash
  sudo ekakeibo start EARLIER-HASH
  ```

  Prints: `Started …:EARLIER-HASH.`
  Then step 25.

If the data itself is damaged, a
rollback does not help: part H or I.

## K. The monthly cost

About **33 USD a month**, from the host
comparison (option A). Prices of
N. Virginia (`us-east-1`), 730 hours,
read in the last days of December 2026.
Another region may cost more (not
verified).

- Machine `t4g.small`: 12.26
- Its public address: 3.65
- Database `db.t4g.micro`: 11.68
- Database storage, 20 GB: about 2.30
  (not verified)
- Machine disk: about 2
- DNS zone at Route 53: 0.50
- The domain name: about 1 (not
  verified)
- Parameter Store: free
- Backup storage, data transfer:
  cents (not verified)

Not in that figure, and not verified:
the Route 53 health check, the alarm,
the logs and the stored images. Expect
one or two USD more.

A new AWS account gets up to 200 USD
in credits over 6 months, so the first
bills may show less.

If the micro size cannot run
PostgreSQL 18, the answer is version
17 at the same price, not a larger
size.

A restored instance (part I) costs as
much as the database again for as long
as it exists.
