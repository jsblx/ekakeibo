# Sign-in with Google: what the owner sets up

The built server (`pnpm build`, then `pnpm start`) lets people in only through Google, and only those on the list of allowed addresses. It does not start without the three settings below. Local development (`pnpm dev`, `pnpm phone`, the tests) keeps its test-only sign-in and needs none of this.

Google is one entry in a list of sign-in methods, and today the only one. [sign-in.md](sign-in.md) describes that structure and what adding a second method would need.

The server does the whole exchange with Google itself: the browser is sent to Google, comes back with a code, and the server swaps that code for a signed answer and checks it (signature, issuer, audience, expiry, a verified email address). The page loads no script from Google. So Google needs a **redirect URI**, not a "JavaScript origin" as V1's button does.

Below, `<PUBLIC_ORIGIN>` is the public address of the app, such as `https://money.example.com`: `https`, no path, no slash at the end.

## 1. A project in the Google Cloud console

1. Open https://console.cloud.google.com and sign in with the Google account that should own the setup.
2. In the project picker at the top, choose **New project**. Give it any name and create it. Make sure it is the selected project for the next steps. (The project V1 uses can be reused instead; then skip to step 3 and create a second client there.)

## 2. The OAuth consent screen

1. In the menu, open **APIs & Services → OAuth consent screen** (the console may call it **Google Auth Platform → Branding**).
2. Fill in an app name, a support email address and a developer contact address. Visitors see the name when they sign in.
3. Audience: **External**. (**Internal** exists only for Google Workspace organisations and would let in only its members.)
4. Scopes (**Data access**): `openid`, `.../auth/userinfo.email` and `.../auth/userinfo.profile`. They are not sensitive, so Google asks for no review.
5. While the publishing status is **Testing**, only the Google accounts listed under **Test users** can sign in, at most 100: add each person there. Or choose **Publish app** to lift that; with only these scopes no verification is needed. Either way, the app's own list (step 5 below) decides who gets in.

## 3. The OAuth client

1. Open **APIs & Services → Credentials** (or **Google Auth Platform → Clients**).
2. **Create credentials → OAuth client ID**.
3. Application type: **Web application**, the same type V1 uses.
4. Leave **Authorized JavaScript origins** empty.
5. Under **Authorized redirect URIs**, add exactly:
   - `<PUBLIC_ORIGIN>/api/sign-in/google/callback`
   - `http://localhost:4273/api/sign-in/google/callback`, to try a build on this computer
6. Create it. Google shows the **client ID** (ends in `.apps.googleusercontent.com`) and the **client secret**. Copy both now; the secret may not be shown in full again, though a new one can be made on the same page.

## 4. The settings of the server

They come from the environment, never from git. [`.env.example`](../.env.example) lists them all with placeholders.

| Setting | Value |
| --- | --- |
| `GOOGLE_CLIENT_ID` | the client ID from step 3 |
| `GOOGLE_CLIENT_SECRET` | the client secret from step 3 |
| `PUBLIC_ORIGIN` | `<PUBLIC_ORIGIN>`. It must match the redirect URI entered at Google, letter for letter |

On the host, set them wherever it keeps secrets. To try on this computer:

```bash
cp .env.example .env      # .env is ignored by git; fill it in, with PUBLIC_ORIGIN=http://localhost:4273
pnpm build
node --env-file=.env build/server/main.js
```

Then open http://localhost:4273 (not `127.0.0.1`: the redirect URI says `localhost`) in Chrome or Firefox. Safari may refuse the secure cookies on `http://localhost`.

If one of the three is missing or empty, the server stops at once with a message that names it. `PUBLIC_ORIGIN` must be `https`, without a path; `http` is taken for `localhost` only, for this try. [production-settings.md](production-settings.md) lists every setting of the server.

## 5. Who may sign in

Being able to sign in at Google is not enough. Add each person's Google address to the list, with `DATABASE_URL` naming the production database as the owner of the tables:

```bash
pnpm people allow someone@example.com
pnpm people list
pnpm people remove someone@example.com   # also ends their sessions at once
pnpm people log                          # the last 50 sign-ins, also the refused ones
```

Someone not on the list who signs in with Google lands back on the sign-in screen and is in the log as `not_listed`.

## Not tested yet

The tests use a made-up Google (a key pair of their own and no network). These need the real client, and have not been tried:

- the full round trip with Google: from the sign-in screen to Google and back into the app, on `http://localhost:4273` and on the public address
- the installed app on a phone: whether the trip to Google and back ends inside the installed app, signed in
- a Google account that is not on the list: it must land on the sign-in screen with nothing, and show in `pnpm people log` as `not_listed`
- signing out and signing in again, also as a different Google account
