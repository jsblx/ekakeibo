# Task 140: deploy rules and public-ready

## Rules changed

Owner rules, marked **(O)**, in `v2/AGENTS.md`. The owner gave leave to change these and no others; every other owner rule stands word for word.

### Goal

- **Before:** The milestone is a working app, running locally, that can do at least everything V1 can. It need not look the same or be built the same way.
- **After:** The milestone is a working app, in production in the cloud, that can do at least everything V1 can. It need not look the same or be built the same way.
- **New:** V2 replaces V1 soon and need not run alongside it.

### Security

- **Before:** Build it to be safe on the open internet, even while it only runs locally.
- **After:** Build it to be safe on the open internet.

- **Before:** Sign-in is with Google, only for listed accounts, set up at the deploy step.
- **After:** In production, sign-in is with Google, only for listed accounts. Google sign-in is required only there; local development keeps its test-only sign-in.

### Hosting, now Deploying

- **Before:** AWS is preferred for the owner, and Vercel must stay possible for others. Either is set up only at the deploy step; until then, add no deploy settings, and nothing that works on only one of them.
- **After:**
  - V2 goes straight to a real production in the cloud. Development and testing happen locally, on made-up data.
  - The host is not chosen yet: AWS, or Vercel with Supabase, are the candidates, and neither is preferred. Add nothing that works on only one host. Terraform is being considered for the infrastructure, not decided.
  - Two environments only: local and production. There is no staging environment.
  - A deploy is started and approved only by the owner. No agent and no automatic step deploys.
  - All three test suites (`pnpm check`, `pnpm test:db`, `pnpm test:e2e`) are green on the exact commit before it is deployed.
  - A migration is always numbered above the highest one applied in production, and is rehearsed on a copy of production before it runs there.
  - A backup is taken before every deploy.
  - Secrets and settings come only from outside git.

The working rule under "Database" (a new migration is numbered higher than the highest existing file) stays beside the new owner rule.

### Not built yet

- **Before:** Nothing is waiting here. The built server (`pnpm build`, `pnpm start`) still listens on 127.0.0.1 unless `HOST` says otherwise. Local development stays local-only, because it believes whoever signs in: phones reach it over Tailscale with `pnpm phone`, never through a public address.
- **After:** The section now lists production as decided but not built (no host chosen, no deploy tooling for v2), and keeps the sentence about 127.0.0.1. The rule about local development moved to "Security", as an owner rule: Local development is never reachable through a public address, because its sign-in believes whoever signs in. Phones reach it over Tailscale with `pnpm phone`.

`v2/README.md` and the root `README.md` were brought into line with these rules. `v2/REVIEW.md` had no line that contradicts them and is unchanged.

## Public-ready findings
