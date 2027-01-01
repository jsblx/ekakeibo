# How sign-in is structured

Google is the only way to sign in to the built server, by the owner's rule in [AGENTS.md](../AGENTS.md). The structure does not assume that it stays the only one. Setting Google up is in [google-sign-in.md](google-sign-in.md).

## The parts

- **Person**: one row in `people`, with a name and an email address. Everything a person owns or is given (accounts, groups, shares) points at this row, never at a sign-in method.
- **Identity**: one row in `identities` for each way that person signs in: the `provider` (`google`) and the `subject`, which is the provider's own id for the account. For Google that is the `sub` claim. The pair is unique, and a person can have several. The table has no list of providers.
- **Session**: a row in `sessions`, with `identity_id` naming the identity that opened it. Sessions from before migration `0497_identities.sql` have none.
- **The list of allowed addresses** (`allowed_emails`) is by email address, whatever the provider. It gates every sign-in and every session.
- **The log** (`sign_in_log`) records the provider of each attempt.

## From a method to a session

Every method ends in `signIn()` in `server/sign-in.ts`, with `{ provider, subject, email, name }` and a proof that the account and the address are the visitor's. That one function applies the rate limit, the list, the log and the cookie, and calls `start_session` in the database, which:

1. refuses an address that is not on the list;
2. finds the identity by provider and subject, and with it the person;
3. failing that, finds the person by the email address, or creates one, and adds the identity.

So people from before the identities table get their Google identity at their next sign-in, and a second provider that reports the same address lands on the same person.

## Methods as a list

A method is a `SignInMethod` (`server/sign-in.ts`): `id` (the provider name, `google`), `label` (what the screen calls it, `Google`), `url` (where the visitor is sent) and `addRoutes`. `createApp` takes `signInMethods`, a list, and adds the routes of each. `server/main.ts` passes `[googleSignIn(settings.google)]`; local development passes its test-only sign-in.

`GET /api/session` answers with `signInMethods: { id, label, url }[]`. The sign-in screen (`app/components/SignIn.tsx`) shows:

- one method: a single "Sign in" button, without a name;
- more than one: a button for each, "Sign in with Google";
- none: "Signing in is not set up on this server yet."

## Adding a second method

None of this is built. A second method needs:

- **A file `server/<provider>-sign-in.ts`** that returns a `SignInMethod`. Its routes prove that the account is the visitor's and then call `signIn()` with its own `provider` and the provider's `subject`.
- **Its settings**, read and checked in `server/settings.ts` and listed in [production-settings.md](production-settings.md) and `.env.example`.
- **An entry in `server/main.ts`**, in the list beside Google. The server still does not start without the three Google settings; changing that is the owner's decision.
- **Tests** as for Google (`tests/db/google-sign-in.test.ts`): a stranger, an unlisted address and a forged answer get nothing.

Choices that are not made yet:

- **Username and password** needs a table for password hashes, and a way to set and reset a password. Neither exists. A reset needs a way to reach the person, such as email, which the server cannot send today.
- **A person without an email address.** `people.email` is required and unique, and the list of who may sign in is by email address. Whether a username-and-password person may have none, and what the list then matches on, is open.
- **Attaching to an existing person.** A new provider's account joins an existing person only through an email address that the provider has verified. A method must pass `signIn()` an address only when that is so (Google: `email_verified`); otherwise anybody who can name an address at a careless provider gets that person's books.
- **A screen to link or unlink methods.** There is none. Today an identity is added only by signing in with a matching address, and never removed.
