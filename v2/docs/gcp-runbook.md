# GCP and Supabase runbook

For the owner. From nothing to v2
running on Cloud Run, with the database
at Supabase, on your own domain, behind
Google sign-in. Top to bottom, one step
at a time.

**Nothing here was ever run on GCP or
on Supabase.** There was no project at
either. A step marked **(not tried)**
was never run by anybody. Where a
printed line is given for such a step,
it is what the command should print,
not what somebody saw. Where a step
says where to click, the page may have
moved since this was written.

Words in CAPITALS are placeholders.
The real values stay on your computer,
at Google and at Supabase, never in git
or a chat: this repository is public.

## Where each step is done

Every step begins with **Where:** and
names one of these places. A step that
names none of its own is done where the
steps it points to are done.

- **Terminal.** The app Terminal on your
  Mac: press Cmd+Space, type `Terminal`,
  press Enter. A grey block marked as
  commands is typed there: copy it, put
  the real value in place of each word
  in CAPITALS, paste it at the prompt,
  press Enter. **Prints:** below a block
  says what the terminal should answer
  when it worked. `command not found` or
  a line with `ERROR` means it did not.
- **The Google Cloud console.**
  https://console.cloud.google.com in
  the browser, signed in with your
  Google account. The bar at the top
  shows the name of the project: from
  step 3 on it must be yours. A page is
  found with the search box in that bar:
  type its name, such as `Billing`, and
  click the result.
- **Search Console.**
  https://search.google.com/search-console
  in the browser. It is another site of
  Google's, with the same Google
  account. Only step 24 uses it.
- **The Supabase dashboard.**
  https://supabase.com/dashboard in the
  browser, signed in, with the project
  opened by a click on its name.
  **Project Settings** is the cogwheel
  in the bar on the left.
- **The Squarespace domains page.**
  https://account.squarespace.com/domains
  in the browser, signed in to
  Squarespace. The domain is registered
  there; its DNS records are not (steps
  23 and 23a).
- **GitHub.** The page of this
  repository at https://github.com in
  the browser, signed in. The steps use
  its tabs **Actions** and **Settings**.
- **The app.** `https://YOUR-DOMAIN` in
  the browser, or the installed app on a
  phone.

**The folder of the terminal.** Steps 1
to 13 work in any folder. Step 14 goes
into `v2/infra/terraform-gcp` of the
repository. Stay there: every later
command works from that folder, except
step 45a, which says so.

**A new terminal window** has forgotten
the folder, the region, and the helpers.
Before anything else, type in it:

```bash
cd PATH/TO/ekakeibo/v2/infra/terraform-gcp
export REGION=us-west1
gcloud config set project YOUR-PROJECT-ID
```

Prints: `Updated property
[core/project].` PATH/TO/ekakeibo is
where the repository is on your Mac.
Then, when the step needs them: the two
helpers of part I (`job`, `said`), the
two of step 19 (`secret`, `put`), and
the line `BUCKET=…` of step 38.

What is built, and where:

- Terraform: `v2/infra/terraform-gcp`
  (its `README.md` explains each file)
- The image: `v2/Dockerfile`
- The deploy:
  `.github/workflows/v2-deploy-gcp.yml`
- The scripts as jobs of the image:
  `v2/scripts/job.ts`

What runs in the end:

- The app: the Cloud Run service
  `ekakeibo`. No instance while nobody
  uses it, never more than one.
- Four Cloud Run jobs from the same
  image: `ekakeibo-migrate`,
  `ekakeibo-backup`, `ekakeibo-rehearse`
  and `ekakeibo-owner` (roles, people,
  restore).
- A dump every night at 09:00 UTC into
  a bucket. A dump is deleted after 90
  nights.
- The database: PostgreSQL at Supabase,
  free plan, reached through its pooler.
  It is not in Terraform.
- The AWS files (`v2/infra/terraform`,
  `v2-deploy.yml`,
  [aws-runbook.md](aws-runbook.md)) stay
  in the repository, unused.

## A. On your computer

- [ ] **1. Tools.** (not tried)
  **Where:** Terminal, in any folder.
  Terraform 1.11 or later, Google's
  `gcloud`, GitHub's `gh`, and `jq`.

  ```bash
  terraform version
  gcloud --version
  gh --version
  jq --version
  ```

  Prints: `Terraform v1.11` or higher,
  `Google Cloud SDK` with a number, and
  two more version lines.

  If one answers `command not found`,
  that tool is missing. Install it as
  its own page says, then open a new
  terminal window and type the four
  lines again:

  - Terraform:
    https://developer.hashicorp.com/terraform/install
  - `gcloud`:
    https://cloud.google.com/sdk/docs/install
  - `gh`: https://cli.github.com
  - `jq`: https://jqlang.org/download/

- [ ] **2. Have at hand.** **Where:**
  nowhere yet. These are things to have
  ready before you start; nothing is
  typed or clicked.

  - A Google account, for GCP and for
    the sign-in client. A payment card:
    Google asks for one.
  - A password manager. You make three
    database passwords in it (steps 9
    and 19): **letters and digits
    only** (they go into an address),
    30 or more long.
  - The name for the app: a subdomain
    such as `app.example.com`, not the
    bare domain `example.com`. Below it
    is YOUR-DOMAIN, and `example.com`
    is the domain it belongs to.
  - Your sign-in to Squarespace, where
    the domain is registered, and to
    where its DNS is run today if that
    is elsewhere (step 23).
  - The two Google addresses that may
    sign in to the app.

## B. GCP: account, project, billing

- [ ] **3. The account and the
  project.** (not tried) **Where:** the
  Google Cloud console, in the browser.
  Open https://console.cloud.google.com
  and sign in. Accept the terms and
  start the free trial: Google asks for
  the card here. Then, in the project
  picker at the top: **New project**.
  Give it a name. Under the name the
  page shows the **project ID**, which
  you may edit now and never again.
  Write it down: YOUR-PROJECT-ID.

  Click **Create**. After some seconds a
  notice at the top right says the
  project is made: click **Select
  project** in it. It worked when the
  bar at the top shows the name of your
  project.

- [ ] **4. Upgrade billing, on day
  one.** (not tried) **Where:** the
  Google Cloud console, page
  **Billing**. In the console:
  **Billing**, then the button
  **Upgrade** (or **Activate full
  account**) at the top.

  Why: a trial account that is not
  upgraded is stopped after 90 days or
  when the 300 USD credit is spent, and
  deleted 30 days later. The free
  allowances that this app lives on are
  the same for an upgraded account, and
  the credit stays until day 90.

  To get there: type `Billing` into the
  search box at the top and click the
  result. It worked when the page no
  longer offers the button and no longer
  says "Free trial" as the status of the
  account.

- [ ] **5. A budget alert.** (not tried)
  **Where:** the Google Cloud console,
  page **Billing**. **Billing**,
  **Budgets & alerts**, **Create
  budget**.

  - Name: `ekakeibo`.
  - Scope: the project of step 3.
  - Amount: **Specified amount**, `5`
    (USD, or the same in the currency
    of your account).
  - Thresholds: 50%, 90% and 100% of
    the actual spend.
  - Notifications: tick **Email alerts
    to billing admins and users**. That
    is you, at the address of your
    Google account.

  **Budgets & alerts** is in the menu on
  the left of the page **Billing**.
  Click **Finish** (or **Save**) at the
  end. It worked when the list under
  **Budgets & alerts** shows `ekakeibo`
  with the amount. The alert only sends
  mail. It stops nothing.

- [ ] **6. Sign the tools in.** (not
  tried) **Where:** Terminal, in any
  folder. Twice: once for `gcloud`, once
  for Terraform. Each opens the browser.

  ```bash
  gcloud auth login
  gcloud auth application-default login
  ```

  Type the first line and press Enter.
  The browser opens: choose your Google
  account, click **Allow**, and come
  back to the terminal. Then the second
  line, the same way.

  Prints: `You are now logged in as …`
  and `Credentials saved to file: …`.

  Then, in this and in every new
  terminal:

  ```bash
  export REGION=us-west1
  gcloud config set project YOUR-PROJECT-ID
  ```

  Prints: `Updated property
  [core/project].`

  Keep `us-west1` (Oregon): it is
  near the database, and the free
  allowances of Cloud Run and Cloud
  Storage count only there and in
  `us-central1` and `us-east1`.

- [ ] **7. Two switches for Terraform.**
  (not tried) **Where:** Terminal, in
  any folder, after the two lines of
  step 6. Terraform switches on the
  services it needs. To be allowed to,
  it needs these two first. A new
  project may have them on already; the
  command does no harm then.

  ```bash
  gcloud services enable \
    serviceusage.googleapis.com \
    cloudresourcemanager.googleapis.com
  ```

  Prints: `Operation … finished
  successfully.`

- [ ] **8. The state bucket.** (not
  tried) **Where:** Terminal, in any
  folder. Terraform does not make its
  own. Choose a name nobody else has at
  Google, such as
  `YOUR-PROJECT-ID-terraform-state`, and
  write it down for step 14:
  YOUR-STATE-BUCKET.

  ```bash
  gcloud storage buckets create \
    gs://YOUR-STATE-BUCKET \
    --location=$REGION \
    --uniform-bucket-level-access \
    --public-access-prevention
  gcloud storage buckets update \
    gs://YOUR-STATE-BUCKET --versioning
  ```

  Prints: `Creating gs://…` and
  `Updating gs://…`.

## C. Supabase: the database

- [ ] **9. The project.** (not tried)
  **Where:** the Supabase dashboard, in
  the browser. Create an account at
  https://supabase.com. Then **New
  project**:

  - Organization: your own, on the
    **Free** plan.
  - Database password: make one in
    your password manager, letters and
    digits only, and paste it. Do not
    use the button that generates one
    unless it gives letters and digits
    only. This is ADMIN_PASSWORD, the
    password of the user `postgres`.
  - Region: **West US (Oregon)**,
    `us-west-2`. It is near Cloud
    Run's `us-west1`, also in Oregon.
    It cannot be changed afterwards.
    How fast it is from Cloud Run: not
    measured.

  Click **Create new project**. It takes
  a minute or two. It worked when the
  page of the project opens and no
  longer says that it is being set up.

  The version: **Project Settings**
  (the cogwheel on the left), then
  **Infrastructure** in its menu, shows
  the PostgreSQL version. It must be 17 or
  lower, for the migration rehearsal.
  A new project is expected to get 17
  (not verified).

- [ ] **10. The pooler address, in
  session mode.** (not tried) **Where:**
  the Supabase dashboard, on the page of
  the project. Nothing is typed: you
  read two things off the page and write
  them down. Cloud Run reaches Supabase
  only through its pooler: the direct
  address has no IPv4. In the project,
  the button **Connect** at the top,
  then **Connection string**, then the
  method **Session pooler**. It shows:

  ```
  postgresql://postgres.PROJECTREF:[YOUR-PASSWORD]@POOLER-HOST:5432/postgres
  ```

  Take two things from it:

  - PROJECTREF: the about 20 small
    letters after `postgres.`. The
    same letters are in the address of
    the project page.
  - POOLER-HOST: what stands between
    `@` and `:5432`, such as
    `aws-0-us-west-2.pooler.supabase.com`.

  The port must be `5432`. Port `6543`
  is the transaction pooler: not that
  one.

  Write both down for step 19. Neither
  is a secret. The password is not shown
  on this page and is not needed here.

  **The user name through the pooler
  is ROLE.PROJECTREF**: the role, a
  dot, the project. So `postgres`
  becomes `postgres.PROJECTREF`, and
  the two roles of the app become
  `ekakeibo_owner.PROJECTREF` and
  `ekakeibo_app.PROJECTREF`. The
  database is always `postgres`.

  The database password is the one of
  step 9. If it is lost: **Project
  Settings**, **Database**, **Reset
  database password**, and then step 19
  again for `ADMIN_DATABASE_URL`.

- [ ] **11. The CA certificate.** (not
  tried) **Where:** the Supabase
  dashboard, then Finder on your Mac.
  **Project Settings**, **Database**,
  **SSL Configuration**, **Download
  certificate**. The browser saves a
  file such as `prod-ca-2021.crt` into
  your folder Downloads. It is no
  secret, but keep it outside the
  repository: in Finder, make a folder
  such as `ekakeibo-production` in your
  home folder and drag the file into it.
  It worked when the file is there; step
  19 asks for its place. The app checks
  the pooler against it
  (`sslmode=verify-full`).

- [ ] **12. Switch the Data API off.**
  (not tried) **Where:** the Supabase
  dashboard. **Project Settings**,
  **Data API**: set the switch **Enable
  Data API** to off and click **Save**.
  It worked when the switch is still off
  after the page is loaded again. The
  app does not use it, and the books are
  in a schema it does not serve anyway
  ([production-roles.md](production-roles.md),
  "On Supabase").

## D. The Google sign-in client

- [ ] **13. The OAuth client, for the
  real address.** (not tried) **Where:**
  the Google Cloud console, pages **APIs
  & Services**, **OAuth consent screen**
  and **Credentials**. Follow
  [google-sign-in.md](google-sign-in.md),
  steps 1 to 3. The project of step 3
  here can be used: then its step 1 is
  done. The redirect URI is
  `https://YOUR-DOMAIN/api/sign-in/google/callback`,
  letter for letter. Keep the client ID
  and the client secret in your password
  manager until step 19.

  It worked when the page
  **Credentials** lists the client under
  **OAuth 2.0 Client IDs**.

## E. Terraform

All of part E runs in the terminal, in
`v2/infra/terraform-gcp`, except step
16.

- [ ] **14. Fill in the two files.**
  (not tried) **Where:** Terminal,
  starting in the folder of the
  repository, and the text editor of
  your Mac.

  ```bash
  cd v2/infra/terraform-gcp
  cp backend.hcl.example backend.hcl
  cp terraform.tfvars.example terraform.tfvars
  ```

  Prints: nothing. The first line
  assumes that the terminal is in the
  folder of the repository; if it is
  not, `cd PATH/TO/ekakeibo` first. Then
  open both in TextEdit:

  ```bash
  open -e backend.hcl terraform.tfvars
  ```

  Two windows open. In each, put the
  real value between the double quotes
  in place of the placeholder, and save
  with Cmd+S:

  - `backend.hcl`: the bucket of
    step 8.
  - `terraform.tfvars`: `project_id`,
    `github_repository` (`OWNER/NAME`)
    and `domain_name` (YOUR-DOMAIN,
    without `https://`). Leave `region`
    and `image_tag` as they are.

  Back in the terminal, check that git
  ignores both:

  ```bash
  git status --short .
  ```

  Prints: nothing.

- [ ] **15. Init.** (not tried with the
  bucket; tried without it) **Where:**
  Terminal, in `v2/infra/terraform-gcp`.

  ```bash
  terraform init -backend-config=backend.hcl
  ```

  Prints: `Terraform has been
  successfully initialized!`

- [ ] **16. Prove the domain first.**
  **Where:** as the steps say. Do steps
  23, 23a and 24 of part H now, then
  come back. Without the proof of step
  24 the apply is refused at the domain
  mapping.

- [ ] **17. Plan.** (not tried)
  **Where:** Terminal, in
  `v2/infra/terraform-gcp`.

  ```bash
  terraform plan
  ```

  Prints at the end: `Plan: … to add,
  0 to change, 0 to destroy.` Some
  dozens to add; the number was never
  seen. Nothing to change or destroy
  the first time.

- [ ] **18. Apply.** (not tried)
  **Where:** Terminal, in
  `v2/infra/terraform-gcp`.

  ```bash
  terraform apply
  ```

  It shows the plan again and asks
  `Enter a value:`. Type `yes` and
  press Enter. It takes some minutes.
  Prints at the end:
  `Apply complete!` and the outputs.

  - **If a service is "not enabled"
    or "has not been used":** it was
    switched on a moment ago. Wait a
    minute and apply again.
  - **If it stops at the domain
    mapping:** the domain is not proven
    for the Google account that runs
    Terraform (step 24). Everything
    else is made. Prove it and apply
    again.

  The app's address now serves
  Google's sample page, not the app:
  the registry is still empty. Each of
  the nine names in Secret Manager
  holds `PLACEHOLDER`.

## F. The secret values

Terraform made nine names in Secret
Manager and never sees a value. You
type each value at a hidden prompt in
your own terminal. Nothing shows on
screen, and the shell history keeps
only `"$V"`. Never put a value into
git, a task or a chat.

- [ ] **19. Set the nine.** (on GCP: not
  tried. The prompt and the addresses:
  tried in zsh and bash with a stand-in
  for `gcloud`.) **Where:** Terminal,
  all of it in one window: the two
  helpers are gone when the window is
  closed.

  First the two helpers:

  ```bash
  secret() { printf '%s: ' "$1"; read -rs V; echo; }
  put() { printf '%s' "$2" | gcloud secrets versions add "$1" \
    --data-file=- --format='value(name)'; }
  ```

  Prints: nothing.

  Google, from step 13. Type the lines
  one pair at a time. After a `secret`
  line the terminal shows the name and
  waits: copy the value in your
  password manager, paste it with
  Cmd+V (nothing shows), then Enter:

  ```bash
  secret GOOGLE_CLIENT_ID
  put GOOGLE_CLIENT_ID "$V"
  secret GOOGLE_CLIENT_SECRET
  put GOOGLE_CLIENT_SECRET "$V"
  ```

  Prints, after each `put`: a line
  that ends in
  `/secrets/NAME/versions/2`.

  The public address, which is no
  secret:

  ```bash
  put PUBLIC_ORIGIN https://YOUR-DOMAIN
  ```

  Prints: a line that ends in
  `/versions/2`.

  The three database addresses. First
  the two parts of step 10, which are
  no passwords. Type them with the
  real values after the `=`:

  ```bash
  REF=PROJECTREF
  POOLER=POOLER-HOST
  ```

  Then the password of step 9, and two
  new ones from your password manager,
  letters and digits only:

  ```bash
  secret ADMIN_PASSWORD
  put ADMIN_DATABASE_URL \
    "postgres://postgres.$REF:$V@$POOLER:5432/postgres?sslmode=verify-full"
  secret OWNER_PASSWORD
  put OWNER_PASSWORD "$V"
  put OWNER_DATABASE_URL \
    "postgres://ekakeibo_owner.$REF:$V@$POOLER:5432/postgres?sslmode=verify-full"
  secret SERVER_PASSWORD
  put SERVER_PASSWORD "$V"
  put DATABASE_URL \
    "postgres://ekakeibo_app.$REF:$V@$POOLER:5432/postgres?sslmode=verify-full"
  unset V
  ```

  Prints: a line that ends in
  `/versions/2` after each `put`, five
  times.

  The certificate of step 11, as the
  file it is. PATH/TO is the folder
  you put it in, such as
  `~/ekakeibo-production`:

  ```bash
  gcloud secrets versions add SUPABASE_CA_CERTIFICATE \
    --data-file=PATH/TO/prod-ca-2021.crt
  ```

  Prints: `Created version [2] of the
  secret [SUPABASE_CA_CERTIFICATE].`

- [ ] **20. Check the names, not the
  values.** (not tried) **Where:**
  Terminal.

  ```bash
  for n in $(gcloud secrets list --format='value(name)'); do
    echo "$n $(gcloud secrets versions list $n \
      --limit=1 --format='value(name)')"
  done
  ```

  Prints: nine names, each with `2`.

  To change a value later: the same
  `secret` and `put`. A job takes the
  newest value at its next run. The
  app takes it when its next instance
  starts: at the latest with the next
  deploy (step 33).

## G. GitHub

- [ ] **21. The environment.** (not
  tried) **Where:** GitHub, in the
  browser: the page of the repository,
  tab **Settings**. In the repository on
  GitHub: Settings, Environments, New
  environment.

  - Name: `production`, exactly. Click
    **Configure environment**.
  - Tick **Required reviewers**, type
    your GitHub name into the box and
    click it in the list. Click **Save
    protection rules**.

  **Environments** is in the menu on the
  left of the tab **Settings**. It
  worked when that page lists
  `production` with "1 protection rule".

  Google lets the deploy sign in only
  from this environment of this
  repository. No key is stored at
  GitHub.

- [ ] **22. Its nine variables.** (not
  tried) **Where:** Terminal, in
  `v2/infra/terraform-gcp`. They are
  names, not secrets. In
  `v2/infra/terraform-gcp`:

  ```bash
  for n in project_id region \
    workload_identity_provider \
    deploy_service_account registry_url \
    registry_host service_name public_origin; do
    gh variable set "$(echo $n | tr a-z A-Z)" \
      --env production \
      --body "$(terraform output -raw $n)"
  done
  gh variable set JOB_NAMES --env production \
    --body "$(terraform output -json job_names)"
  ```

  Prints: nine lines,
  `✓ Created variable PROJECT_ID for …`
  and so on. They also show on GitHub:
  **Settings**, **Environments**,
  `production`, under **Environment
  variables**.

## H. The domain

DNS has two levels, by the owner's
decision of 1 January 2027.

1. **The domain itself**, `example.com`.
   Its records are in one zone at Google
   (Cloud DNS) that you make and change
   by hand, in a GCP project of its own.
   It is in no app's repository, and
   nothing automated ever holds a right
   on it. It holds what belongs to the
   whole domain (mail, proofs of
   ownership) and one record for each
   app, which hands the app's name down.
2. **Each app's own name**, such as
   `app.example.com`, and everything
   under it. That is a zone of the app's
   own, made by the app's Terraform. The
   app changes it without you.

Squarespace stays the place where the
domain is registered and billed. It
holds no records any more: it only says
which name servers answer for the
domain. The records are not kept there
because Squarespace has no usable
command line, so every new address would
wait for your hands.

What happens, in this order:

1. **See where the DNS of the domain is
   run today** (step 23).
2. **The domain's zone, by hand, once**
   for the domain and all its apps (step
   23a): make the zone at Google, copy
   the old records into it, point
   Squarespace at it.
3. **Google wants proof that the domain
   is yours** (step 24), once. It gives
   you a line of text, and you put it
   into the domain's zone as a TXT
   record. Only the holder of a domain
   can do that, so Google then believes
   you. Before `terraform apply`.
4. **One hand-down record for the app**
   (step 25), once for each app, after
   `terraform apply`: an NS record in
   the domain's zone that says "for
   `app.example.com` and everything
   under it, ask the app's zone".
5. **The rest is the app's.** `terraform
   apply` has made the app's zone and
   put into it the records that point
   YOUR-DOMAIN at Cloud Run (the "domain
   mapping"). Google gets the
   certificate for `https` by itself and
   renews it by itself. You install
   nothing.

**Domain mapping is a Preview feature of
Cloud Run.** Google calls it not
production-ready and may change it. It
is the free way; for two people that is
the choice the owner made (option J of
the host comparison). If it disappoints,
the other ways are named in that
comparison.

- [ ] **23. Check where your domain's
  DNS is run.** (not tried) **Where:**
  the Squarespace domains page, in the
  browser. Open
  https://account.squarespace.com/domains
  and sign in. Click the name
  `example.com` in the list. In the menu
  on the left click **DNS**, then
  **Domain Nameservers**. The page shows
  one of two things:

  - **Squarespace's own name servers**,
    and **DNS Settings** in the same
    menu lists the records of the
    domain: the DNS is run at
    Squarespace.
  - **Custom name servers**, and no
    records: the DNS is run elsewhere,
    and the names say where. Names with
    `awsdns` in them are AWS Route 53,
    where this domain was before. Names
    that end in `googledomains.com` are
    Cloud DNS at Google: if they are
    those of step 23a d, that step is
    done.

  Write down which it is: that place is
  "the old provider" in step 23a.

  **Switching name servers drops every
  record the old provider held.** The
  new servers know only what you put
  into them. A mail record (MX) that is
  missing means mail does not arrive. So
  step 23a copies first and switches
  last.

- [ ] **23a. The domain's zone, by hand,
  once.** (not tried) **Where:** the
  Google Cloud console and Terminal, the
  old provider's page, and the
  Squarespace domains page. Once for the
  domain: a second app starts at step 24
  or 25.

  **a. A project of its own.** In the
  Google Cloud console, as in step 3:
  **New project**, with a name such as
  `domains`. Write down its id:
  YOUR-DOMAIN-PROJECT. It is not the
  project of the app, so the app's
  Terraform and the app's accounts never
  come near it. If the console asks for
  a billing account, choose the same
  one. Then, in the terminal, in any
  folder:

  ```bash
  gcloud services enable dns.googleapis.com \
    --project YOUR-DOMAIN-PROJECT
  ```

  Prints: `Operation … finished
  successfully.`

  **b. The zone.** Choose a name for it,
  such as `example-com`: DOMAIN-ZONE.
  Mind the dot at the end of
  `example.com.`

  ```bash
  gcloud dns managed-zones create DOMAIN-ZONE \
    --project YOUR-DOMAIN-PROJECT \
    --dns-name example.com. \
    --description "The domain itself. By hand only."
  ```

  Prints: `Created
  […/managedZones/DOMAIN-ZONE].`

  **c. Copy the old records.** Open the
  list of records at the old provider.
  At Route 53: the AWS console, **Route
  53**, **Hosted zones**, `example.com`.
  At Squarespace: **DNS**, **DNS
  Settings**. Copy every record, except:

  - the NS and SOA records of
    `example.com` itself: the new zone
    has its own;
  - an old record for YOUR-DOMAIN, the
    name of the app: step 25 takes its
    place;
  - at Squarespace, the block of
    Squarespace's own records
    (**Squarespace Defaults** or
    similar), unless a Squarespace site
    runs on the domain.

  Look above all for mail and proofs:
  every `MX` record, and every `TXT`
  record (a line that begins with
  `v=spf1`, names that begin with
  `_dmarc` or end in `_domainkey`, lines
  that begin with
  `google-site-verification=` or another
  service's name), and every `CNAME` a
  mail or other service asked for.

  One command for each name and type.
  Two examples, a mail record and a text
  record of the domain itself:

  ```bash
  gcloud dns record-sets create example.com. \
    --project YOUR-DOMAIN-PROJECT \
    --zone DOMAIN-ZONE \
    --type MX --ttl 3600 \
    --rrdatas "10 mail.example.net."
  gcloud dns record-sets create example.com. \
    --project YOUR-DOMAIN-PROJECT \
    --zone DOMAIN-ZONE \
    --type TXT --ttl 3600 \
    --rrdatas '"v=spf1 include:example.net ~all"'
  ```

  Prints, each: a line with the name,
  the type and the value. Every name
  ends in a dot, also inside a value. A
  text value stands in double quotes
  inside single quotes. A name that has
  several values of one type gets them
  in one command, with commas between
  them.

  Then compare, line by line, with the
  list at the old provider:

  ```bash
  gcloud dns record-sets list \
    --project YOUR-DOMAIN-PROJECT \
    --zone DOMAIN-ZONE
  ```

  **d. The zone's name servers.**

  ```bash
  gcloud dns managed-zones describe DOMAIN-ZONE \
    --project YOUR-DOMAIN-PROJECT \
    --format 'value(nameServers)'
  ```

  Prints: four names such as
  `ns-cloud-a1.googledomains.com.`

  **e. Point Squarespace at them.** On
  the Squarespace domains page,
  `example.com`, **DNS**, **Domain
  Nameservers**: choose **Use custom
  nameservers**, type the four names,
  without the dot at the end, in place
  of what is there, and save. If
  **DNSSEC** in the same menu is
  switched on, switch it off first: the
  new zone does not sign, and the domain
  would stop answering.

  **f. Check.** In the terminal:

  ```bash
  dig +short NS example.com
  dig +short MX example.com
  ```

  Prints: the four names of **d**, then
  the mail record as it was. The switch
  mostly shows within an hour and can
  take two days. Keep the old provider's
  zone for some days, then delete it
  there: Route 53 bills a zone every
  month.

- [ ] **24. The proof.** (not tried)
  **Where:** the browser, in Google's
  Search Console, and Terminal. After
  step 23a, before step 17.

  **a. Start it, at Google.** Open
  https://search.google.com/search-console,
  signed in with **the same Google
  account as in step 6**. The round
  picture at the top right shows which
  account it is.

  - The first time, the page says
    "Welcome to Google Search Console"
    and shows two boxes.
  - If you used it before: click the
    name of the property at the top
    left, then **Add property**. The
    same two boxes open.

  In the left box, **Domain**, type
  `example.com`: the bare domain,
  without `https://` and without `www`,
  though the app gets a subdomain. Click
  **Continue**. If the domain is proven
  already (for an earlier app, with the
  same Google account), go to **e**.

  **b. Where the record comes from.** A
  window opens: "Verify domain ownership
  via DNS record". Under **Select record
  type** leave **TXT**. Below it stands
  one line that begins with
  `google-site-verification=`, with a
  button **Copy** beside it. Click
  **Copy**. That line is the value of
  the record you add. It is no secret.
  Leave this tab open.

  **c. Add it to the domain's zone.** In
  the terminal, with the line pasted
  between the double quotes:

  ```bash
  gcloud dns record-sets create example.com. \
    --project YOUR-DOMAIN-PROJECT \
    --zone DOMAIN-ZONE \
    --type TXT --ttl 300 \
    --rrdatas '"google-site-verification=…"'
  ```

  Prints: a line with `example.com.`,
  `TXT` and your line.

  If it says that the record already
  exists, `example.com` has text records
  already (for mail, copied in step
  23a). A name holds all its text values
  in one record: type the same command
  with `update` in place of `create`,
  and after `--rrdatas` every old value
  and yours, each in its own quotes,
  with commas between them:

  ```bash
    --rrdatas '"v=spf1 include:example.net ~all"','"google-site-verification=…"'
  ```

  **d. Confirm that it took.** Wait a
  minute. Back in the tab of Search
  Console, click **Verify**. It worked
  when the window shows a green tick and
  **Ownership verified**.

  If it says that the verification
  failed or that the record was not
  found, the record has not arrived at
  Google yet, or the name servers of
  step 23a have not switched yet: wait
  and click **Verify** again. If you
  closed the window meanwhile, add the
  property again as in **a**: Google
  shows the same line, and **Verify** is
  there again.

  To see without Google's verdict
  whether the record is out:

  ```bash
  dig +short TXT example.com
  ```

  Prints: your line, among the others.

  Leave the TXT record in place
  afterwards. Google looks for it again
  from time to time.

  **e. See it once more.** In Search
  Console, click **Settings** at the
  bottom of the menu on the left, then
  **Ownership verification**. It says
  "You are a verified owner". This is
  the check to rely on.

  Then back to step 17.

- [ ] **25. The hand-down record for the
  app.** (not tried) **Where:**
  Terminal, in `v2/infra/terraform-gcp`.
  After step 18. Once for this app.

  ```bash
  terraform output name_servers
  ```

  Prints: four names such as
  `ns-cloud-b1.googledomains.com.` They
  are the name servers of the app's
  zone, and mostly not the same four as
  those of the domain's zone. Put them
  into the domain's zone as one NS
  record for the name of the app. Mind
  the dot after YOUR-DOMAIN:

  ```bash
  NS=$(terraform output -json name_servers \
    | tr -d '[]"\n')
  echo $NS
  gcloud dns record-sets create YOUR-DOMAIN. \
    --project YOUR-DOMAIN-PROJECT \
    --zone DOMAIN-ZONE \
    --type NS --ttl 3600 \
    --rrdatas "$NS"
  ```

  Prints: the four names in one line
  with commas between them, then a line
  with YOUR-DOMAIN, `NS` and the four
  names.

  Check that the name is handed down and
  answers:

  ```bash
  dig +short NS YOUR-DOMAIN
  dig +short YOUR-DOMAIN
  ```

  Prints: the four names, then four
  addresses that begin with `216.239.`

  That was the last time this app needs
  your hands in the domain's zone.

  **What the app does by itself.**
  Nothing to do here; this is what to
  expect.

  - `terraform apply` made the zone
    `ekakeibo-app` for YOUR-DOMAIN, in
    the project of the app, and put four
    A and four AAAA records into it: the
    addresses of Google's front end,
    which is what the domain mapping
    needs. To compare with what Cloud
    Run itself asks for: `terraform
    output domain_mapping_records`. For
    a subdomain it is expected to name a
    CNAME to `ghs.googlehosted.com.`;
    the top of a zone cannot hold a
    CNAME, so the zone holds the
    addresses instead.
  - Another name under the app's, such
    as `preview.YOUR-DOMAIN` or
    `api.YOUR-DOMAIN`: a line in
    `extra_names` in `terraform.tfvars`
    (the example file shows one), then
    `terraform apply`. No record at
    Squarespace, none in the domain's
    zone.
  - For anything automated that changes
    DNS there is one service account,
    `ekakeibo-dns`. Its only right is
    the role `roles/dns.admin` on the
    zone `ekakeibo-app`. It has no DNS
    right on the project and none on the
    domain's zone, which is in another
    project. It has no key, and nobody
    may act as it until you say who.

- [ ] **26. Wait for the certificate.**
  (not tried) **Where:** Terminal.
  Nothing to do but wait and look.
  Google issues it by itself once the
  records answer. Mostly within 15
  minutes to an hour; it can take up to
  a day. Until then
  `https://YOUR-DOMAIN` fails in the
  browser. Check:

  ```bash
  gcloud beta run domain-mappings describe \
    --domain YOUR-DOMAIN --region $REGION \
    --format='table(status.conditions.type,status.conditions.status)'
  ```

  Prints: `Ready`,
  `CertificateProvisioned` and
  `DomainRoutable`, each with `True`
  when it is done. While it waits,
  one says `Unknown`. Then:

  ```bash
  curl -sI https://YOUR-DOMAIN | head -n 1
  ```

  Prints: `HTTP/2 200`. It is still
  Google's sample page.

  The same can be seen in the Google
  Cloud console: type `Cloud Run` into
  the search box, click the result, then
  **Domain mappings**. The row of
  YOUR-DOMAIN shows a green tick when it
  is done.

  You need not wait here: go on with
  part I up to step 32. The first
  deploy (step 33) needs the
  certificate.

## I. The first image, roles, people, deploy, sign-in

There is no machine and no shell. You
run the scripts as Cloud Run jobs, from
the terminal on your Mac. A job does
not print into your terminal: what it
said is read from the log. Two
helpers: paste them into the terminal
once, and again in every new terminal
window (with `REGION` of step 6):

```bash
job() { local j=$1; shift; gcloud run jobs execute "ekakeibo-$j" \
  --region "$REGION" --wait "$@"; }
said() { gcloud logging read \
  "resource.type=cloud_run_job AND resource.labels.job_name=ekakeibo-$1" \
  --freshness=15m --order=asc --format='value(textPayload)'; }
```

Prints: nothing. `job` ends with
`Execution [ekakeibo-…] has
successfully completed.` or with an
error. `said` prints what that job's
runs printed in the last 15 minutes;
the lines can take some seconds to
arrive. (Both: tried in zsh and bash
with a stand-in for `gcloud`; on GCP
not tried.)

- [ ] **27. Build and push the first
  image.** (not tried) **Where:**
  Terminal, in `v2/infra/terraform-gcp`.
  The workflow file must be on `main`.
  The image is built on GitHub, not on
  your computer.

  ```bash
  gh workflow run v2-deploy-gcp.yml \
    --ref main -f action='image only'
  ```

  Prints: `✓ Created workflow_dispatch
  event for v2-deploy-gcp.yml at main`.

- [ ] **28. Approve it.** (not tried)
  **Where:** GitHub, in the browser: the
  page of the repository, tab
  **Actions**. Click the run
  `v2-deploy-gcp` at the top of the
  list; it says "Waiting". Click
  **Review deployments**, tick
  `production`, click **Approve and
  deploy**. Works on a phone. The run
  then shows its steps: click the job to
  read them. It worked when the run gets
  a green tick. The step "Build and push
  the image" ends with `Pushed the image
  HASH.`, and the next one puts the
  image into the four jobs.

  HASH is the commit of `main`, all 40
  characters. In the terminal:

  ```bash
  git rev-parse origin/main
  ```

- [ ] **29. The roles.** (not tried)
  **Where:** Terminal, with the helpers
  `job` and `said` from above.

  ```bash
  job owner --args=scripts/job.ts,roles
  said owner
  ```

  Prints: `Roles are ready:
  ekakeibo_owner for migrations,
  ekakeibo_app for the server.`

  This is the first connection to
  Supabase. If it fails here, `said
  owner` shows why, without an address
  or a password. What only this run
  shows is listed in
  [production-roles.md](production-roles.md),
  "On Supabase": that the certificate
  verifies, that `postgres` may make
  and grant what the script asks for.

- [ ] **30. The first migration.** (not
  tried) **Where:** Terminal.

  ```bash
  job migrate
  said migrate
  ```

  Prints: `Applied 0001_…` with every
  migration up to `0497`. This is also
  the first login of
  `ekakeibo_owner.PROJECTREF` through
  the pooler.

- [ ] **31. Allow the two people.** (not
  tried) **Where:** Terminal. Their
  Google addresses:

  ```bash
  job owner --args=scripts/job.ts,people,allow,PERSON-ONE@example.com
  job owner --args=scripts/job.ts,people,allow,PERSON-TWO@example.com
  ```

  Prints: `Execution […] has
  successfully completed.` after each.

- [ ] **32. See the list.** (not tried)
  **Where:** Terminal. Without `--args`
  the job runs `people list`:

  ```bash
  job owner
  said owner
  ```

  Prints, among the lines of the runs
  before: `… may sign in.` twice, and
  the two addresses, each with
  `(0 open sessions)`.

- [ ] **33. The first deploy.** (not
  tried) **Where:** GitHub, tab
  **Actions**, to look; then Terminal,
  in `v2/infra/terraform-gcp`. Before
  you start:

  - The three suites are green on HASH
    on GitHub, in the tab **Actions**
    (a green tick beside each): `V2 Lint, Types
    & Unit Tests`, `V2 Database Tests`,
    `V2 Playwright Tests`. The workflow
    checks this itself and refuses
    otherwise.
  - Step 26 says `True` three times.

  ```bash
  gh workflow run v2-deploy-gcp.yml \
    --ref main -f action=deploy
  ```

  Prints: `✓ Created workflow_dispatch
  event for v2-deploy-gcp.yml at main`.
  Approve as in step 28, on GitHub. In
  order it:
  checks the suites, builds the image,
  runs the backup job, rehearses the
  pending migrations on that dump in a
  PostgreSQL inside the job's own
  container, migrates, starts the
  image, asks the health URL. It stops
  at the first failure, and a failed
  job names the page of its log. All
  of this is read on GitHub, on the
  page of the run. The last step
  prints:
  `Healthy: commit HASH, migration 0497.`

- [ ] **34. Check it yourself.** (not
  tried) **Where:** Terminal.

  ```bash
  curl -s https://YOUR-DOMAIN/api/health
  ```

  Prints: `"server":"ok"`,
  `"database":"ok"`, the commit and
  `"migration":"0497"`. The first
  answer after a quiet time takes some
  seconds: an instance starts.

  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' \
    https://YOUR-DOMAIN/api/accounts
  ```

  Prints: `401`.

- [ ] **35. Sign in with Google**, both
  of you. **Where:** the app, at
  `https://YOUR-DOMAIN` in the browser
  and in the installed app on a phone;
  then Terminal. Click the button to
  sign in with Google and choose your
  account. It worked when the app opens
  with your name. Then try an address
  that is not on the list: it lands on
  the sign-in screen again. (not tried:
  the real Google was never used. See
  "Not tested yet" in
  [google-sign-in.md](google-sign-in.md).)

  Then, in the terminal:

  ```bash
  job owner --args=scripts/job.ts,people,log
  said owner
  ```

  Prints: the last sign-ins, the
  refused one as `not_listed`. Each
  must show your real internet
  address, not one of Google's: that
  is what `TRUSTED_PROXIES=1` is for.

**Every later deploy** is step 33 on
the new commit, then step 34.

## J. The rehearsal, with made-up data

Nothing real is in the database yet.
Everything in this part is actually
done, not read. It is the dress
rehearsal of [go-live.md](go-live.md),
step 13. All of part J: (not tried).

- [ ] **36. Made-up books.** **Where:**
  the app, at `https://YOUR-DOMAIN` in
  the browser. Signed in to the app: add
  an account and a few transactions, or
  import
  `v2/tests/samples/made-up-one-amount.csv`.
  Share one account with the other
  person. Note how many accounts and
  transactions there are.

- [ ] **37. The nightly backup, by
  hand.** **Where:** Terminal.

  ```bash
  job backup
  said backup
  ```

  Prints: `Wrote
  /dumps/dumps/ekakeibo-DATE.sql: …
  bytes, highest migration 0497.`

  Then the same through the scheduler
  that runs it every night, to see
  that it may:

  ```bash
  gcloud scheduler jobs run \
    ekakeibo-nightly-backup --location $REGION
  sleep 120
  gcloud run jobs executions list \
    --job ekakeibo-backup --region $REGION --limit 3
  ```

  Prints: two runs (three with the
  deploy's), the newest started by the
  scheduler, each marked as succeeded.

- [ ] **38. Find the dump in the
  bucket.** **Where:** Terminal, in
  `v2/infra/terraform-gcp`. In
  `v2/infra/terraform-gcp`:

  ```bash
  BUCKET=$(terraform output -raw dump_bucket)
  gcloud storage ls -l gs://$BUCKET/dumps/
  ```

  Prints: one line for each dump, with
  its size, such as
  `ekakeibo-2027-01-31T090000Z.sql`.
  Take the newest as FILE: the name
  only, without `gs://` and `dumps/`.

- [ ] **39. One migration rehearsal.**
  **Where:** Terminal.

  ```bash
  job rehearse
  said rehearse
  ```

  Prints: `Rehearsed on
  /dumps/dumps/FILE, on a PostgreSQL
  inside this container.`, the row
  counts, and `SUCCESS`. It touches
  neither Supabase nor the bucket.

- [ ] **40. Empty the database.**
  **Where:** the Supabase dashboard,
  page **SQL Editor**; then Terminal. A
  restore goes into an empty database
  only, and the free plan has one
  database. So the made-up books go
  first. That is the point of the
  rehearsal: they must come back from
  the dump.

  In the Supabase dashboard, click
  **SQL Editor** in the bar on the
  left. In the empty query that opens
  (or after **+**, **Create a new
  snippet**), paste the three lines
  and click **Run**. If it asks
  whether you mean to run a
  destructive query, confirm:

  ```sql
  grant ekakeibo_owner to postgres;
  drop schema ekakeibo cascade;
  drop table public.schema_migrations;
  ```

  Shows, under the query: `Success. No
  rows returned`. The first line lets the admin user
  drop what the owner role owns; that
  Supabase's `postgres` may say it:
  not verified.

  Then, in the terminal:

  ```bash
  curl -s https://YOUR-DOMAIN/api/health
  ```

  Prints: `"migration":null`, or an
  error. The books are gone.

- [ ] **41. Restore from the dump.**
  **Where:** Terminal.

  ```bash
  job owner --args=scripts/job.ts,restore,FILE
  said owner
  ```

  Prints: `Loaded
  /dumps/dumps/FILE: highest migration
  0497. ekakeibo_owner owns
  everything.`

- [ ] **42. Check that the books are
  back.** **Where:** Terminal, and the
  app in the browser.

  ```bash
  curl -s https://YOUR-DOMAIN/api/health
  ```

  Prints: `"database":"ok"` and
  `"migration":"0497"`.

  Open the app in the browser, both of
  you. The accounts and transactions of
  step 36
  are there, as many as you noted, and
  the shared account is still shared.
  If the app asks you to sign in
  again, do. Then, in the terminal:

  ```bash
  job owner
  said owner
  ```

  Prints: the two addresses.

- [ ] **43. One way back tried.**
  **Where:** as in steps 48, 49 and 34.
  Part M with the HASH that runs: the
  same image again. Then step 34.

- [ ] **44. Empty the database again**,
  for the real books. **Where:** the
  Supabase dashboard, page **SQL
  Editor**; then Terminal. Step 40 once
  more (the `grant` line does no harm
  the second time). Then, in the
  terminal, the tables, and the people,
  since the list is emptied too:

  ```bash
  job migrate
  job owner --args=scripts/job.ts,people,allow,PERSON-ONE@example.com
  job owner --args=scripts/job.ts,people,allow,PERSON-TWO@example.com
  ```

  Prints: `Execution […] has
  successfully completed.` three
  times. Then step 34, and sign in to
  the app once each:
  loading the books needs you to be in
  the database.

  The made-up dumps can go:

  ```bash
  gcloud storage rm "gs://$BUCKET/dumps/*"
  ```

  Prints: `Removing gs://…` for each.

## K. Loading the real books

Last, and only after part J went
through. Two ways; take one. Both are
in [go-live.md](go-live.md), steps 15
and 15b.

- [ ] **45a. From the Google Sheet, with
  the loader.** (not tried against
  Supabase) **Where:** Terminal, in the
  folder `v2` of the repository, not in
  `v2/infra/terraform-gcp`. Stop editing
  the sheet, export it, and follow
  [load-from-sheet.md](load-from-sheet.md)
  from start to end. On this host:

  - The loader runs on your computer,
    from `v2/`. Supabase's pooler can
    be reached from there.
  - The scratch database is the local
    one: `pnpm dev` in another window,
    and the load without
    `DATABASE_URL`. Look at the result
    in the local app.
  - For the real load, the address of
    the owner role, typed hidden, and
    the certificate of step 11:

    ```bash
    read -rs DATABASE_URL && export DATABASE_URL
    export NODE_EXTRA_CA_CERTS=PATH/TO/prod-ca-2021.crt
    pnpm load:sheet ~/sheet-load/sheet.xlsx \
      --settings ~/sheet-load/sheet-settings.json \
      --write --as YOU@example.com
    ```

    At the hidden prompt, paste
    `postgres://ekakeibo_owner.PROJECTREF:OWNER_PASSWORD@POOLER-HOST:5432/postgres?sslmode=verify-full`
    with the real parts, then Enter.

  It is kept only when it prints
  `Everything matches. The load is
  written.` Then close that terminal,
  take a backup (`job backup`), and
  delete the snapshot.

- [ ] **45b. Or from another eKakeibo,
  as one file.** (not tried on GCP)
  **Where:** the browser: the other
  eKakeibo, then the app at
  `https://YOUR-DOMAIN`. When the books
  are already in an eKakeibo, for
  example a local one that the sheet was
  loaded into. Everything happens in the
  browser.

  1. In the other eKakeibo, each of
     you: More, Import
     and export, "Download
     everything". The file is readable
     by anybody who has it: keep it
     out of the repository.
  2. In the app at
     `https://YOUR-DOMAIN`, signed in:
     More, Import and
     export, choose the file, read
     what it holds, Confirm. Every
     line of the table afterwards must
     say "Matches".
  3. The second person does the same
     with their own file.
  4. In the terminal, take a backup
     (`job backup`), then delete the
     files from your Mac.

## L. Restore from a dump

A plain dump goes to the bucket every
night at 09:00 UTC and before every
deploy. A dump stays 90 nights.
Supabase's free plan keeps no backups
of its own and cannot go back to a
point in time: these dumps are the
only way back. Entries made after the
dump are not in it. All of part L:
(not tried), except that steps 38, 40
and 41 are the same as in the
rehearsal.

- [ ] **46. Pick the dump.** **Where:**
  Terminal, in `v2/infra/terraform-gcp`.
  Step 38. A dump that was deleted or
  overwritten by mistake is still there
  as an old version:

  ```bash
  gcloud storage ls -a gs://$BUCKET/dumps/
  ```

  Prints: every version, each name
  with `#` and a number. Copy one back
  under a new name with
  `gcloud storage cp 'gs://…#NUMBER' gs://$BUCKET/dumps/ekakeibo-restored.sql`.

- [ ] **47a. Into the same project.**
  **Where:** as in the steps it names:
  Terminal, and the Supabase dashboard
  for step 40. If the database still
  answers, take one more dump of what is
  there first (`job backup`). Then step
  40 (empty it), step 41 (restore FILE),
  step 42.

- [ ] **47b. Into a new Supabase
  project**, when the old one is lost.
  **Where:** the Supabase dashboard for
  steps 9 to 12, Terminal for the rest.
  Steps 9 to 12 for the new project.
  Then step 19 again, only the part with
  the three database addresses, with the
  new PROJECTREF, POOLER-HOST and
  ADMIN_PASSWORD and the **same**
  OWNER_PASSWORD and SERVER_PASSWORD. If
  the certificate file differs, that
  line too. Then step 41: the restore
  makes the roles itself. Then start the
  app again so that it takes the new
  address: part M with the HASH that
  runs. Then step 42.

## M. Rollback

Any earlier image that is still in
the registry can be started again.
The registry keeps the three newest
and any that is younger than a week.
No migration is undone: a rollback
fits when the old version still works
with the tables as they are. All of
part M: (not tried).

- [ ] **48. Which images there are.**
  **Where:** Terminal, in
  `v2/infra/terraform-gcp`. In
  `v2/infra/terraform-gcp`:

  ```bash
  gcloud artifacts docker images list \
    "$(terraform output -raw registry_url)" \
    --include-tags --sort-by=CREATE_TIME \
    --format='table(createTime,tags)'
  ```

  Prints: a time and a tag for each
  image, the oldest first. The tag is
  the commit.

- [ ] **49. Start the earlier one:**
  **Where:** Terminal, in
  `v2/infra/terraform-gcp`. Then GitHub,
  tab **Actions**.

  ```bash
  gh workflow run v2-deploy-gcp.yml --ref main \
    -f action=rollback -f image_tag=EARLIER-HASH
  ```

  Prints: `✓ Created workflow_dispatch
  event for v2-deploy-gcp.yml at main`.
  Approve as in step 28, on GitHub. It
  takes a backup first. The last step,
  on the page of the run, prints:
  `Healthy: commit EARLIER-HASH.`

- [ ] **50. If GitHub is down:**
  **Where:** Terminal, in
  `v2/infra/terraform-gcp`.

  ```bash
  gcloud run services update ekakeibo \
    --region $REGION \
    --image "$(terraform output -raw registry_url):EARLIER-HASH"
  ```

  Prints: `Service [ekakeibo] revision
  […] has been deployed and is serving
  100 percent of traffic.` Then
  step 34.

If the data itself is damaged, a
rollback does not help: part L.

## N. A paused Supabase project

Supabase pauses a free project after
one week without activity. The nightly
backup connects every night, so it
should never come to that; whether
Supabase counts that as activity: not
verified. All of part N: (not tried).

How it shows: the app says it cannot
reach the database, `/api/health`
answers `"database":"unreachable"`,
the nightly backup fails, and Supabase
sends a mail.

- [ ] **51. Bring it back.** **Where:**
  the Supabase dashboard. At Supabase,
  open the project: the page says it is
  paused and has a button **Restore
  project** (or **Resume**). Click it
  and wait some minutes, until the page
  shows the project as running again.
  The data, the roles and the addresses
  are kept. Then step 34.

  For how long a paused project can be
  brought back: not found. Do not
  leave it paused. If the button is
  gone, the way back is the newest
  dump: step 47b.

## O. Moving away

Nothing in the app is tied to Google
or Supabase: the database is plain
PostgreSQL and the app is one
container image. Two ways to take the
books along. Both: (not tried from
here).

- **Export and import, in the app**,
  in the browser. Each of you: More, Import and
  export, "Download everything". On
  the new host, with a migrated, blank
  database and both addresses allowed:
  sign in, More, Import and export,
  choose the file, Confirm; every line
  must say "Matches". This is step 45b
  the other way round. What the file
  holds and leaves out:
  [task-172-import-export.md](../../docs/changes/task-172-import-export.md).
- **The plain dump.** It holds
  everything, also the list of who may
  sign in, in plain text. In the
  terminal, with `BUCKET` of step 38
  and FILE the name of a dump:

  ```bash
  gcloud storage cp gs://$BUCKET/dumps/FILE \
    ~/ekakeibo-backups/FILE
  ```

  Load it into an empty database of
  any PostgreSQL 17 or later with
  `pnpm db:restore`
  ([backup-and-restore.md](backup-and-restore.md)).
  Keep the file outside git and delete
  it afterwards.

The AWS shape is still in the
repository for that case
([aws-runbook.md](aws-runbook.md)).

To take everything down at Google:
in the terminal, `terraform destroy`
in `v2/infra/terraform-gcp` (not
tried), after the last dump is copied
away. Then delete the Supabase project
(Supabase dashboard, **Project
Settings**, **General**, **Delete
project**) and the hand-down record of
step 25 in the domain's zone (`gcloud
dns record-sets delete YOUR-DOMAIN.
--type NS`, with the project and zone
of step 23a). The domain's zone itself
stays: it serves the whole domain.

## P. The monthly cost

**0 USD a month is expected** but for
DNS (about 0.50 USD, below), with no
end date, from the host comparison
(option J). Read in the last days of
December 2026; partly not verified.
The first bill tells. The budget alert
of step 5 mails you long before it
matters.

Free, each month:

- Cloud Run, the app: 2 million
  requests, 180,000 CPU-seconds (50
  hours of a busy server). Billed only
  while a request is answered.
- Cloud Run, the jobs: 240,000
  CPU-seconds. A nightly dump uses
  under 1%.
- The bucket: 5 GB, in `us-west1`.
- Supabase Free: a database of 500 MB
  (about 440,000 transactions, an
  estimate), 5 GB of traffic.
- The scheduler: three jobs for each
  billing account; this uses one (not
  verified).

What would cost money:

- **Secrets:** 6 versions are free.
  Nine names with two versions each
  are 18. Expect some cents to about
  1 USD a month (rate not verified).
- **Images:** 0.5 GB is free, and
  three images are more. Cents (rate
  not verified).
- **DNS:** Cloud DNS has no free
  amount. A zone is 0.20 USD a month,
  and there are two: the domain's and
  the app's. With the questions asked
  of them, expect about 0.50 USD a
  month (rates not verified).
- **More use than two people:** above
  the free amounts Cloud Run bills
  0.40 USD for a million requests and
  0.000024 USD for a CPU-second.
- **Another region** than
  `us-west1`, `us-central1` or
  `us-east1`: the free amounts do not
  count there.
- **A minimum of one instance**, so
  that the first answer is not slow:
  the app then runs all month.
- **A load balancer** in place of the
  domain mapping: around 18 USD a
  month (not verified).
- **Supabase Pro**, 25 USD a month:
  only if you choose it, for more than
  500 MB, for no pausing, or for
  backups of theirs. Past 500 MB
  nothing is deleted: Supabase warns,
  and may then set the project
  read-only.
- **Squarespace** bills the domain
  name as before, once a year. That is
  not new.
- **Not upgrading billing** (step 4)
  costs no money but the project:
  stopped after 90 days.
