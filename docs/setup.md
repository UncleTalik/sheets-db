# Backend setup — deep reference

The happy-path setup lives in the [root README](../README.md#getting-started).
This document covers the same steps with more context, plus troubleshooting.

## What each Apps Script file does

| File | Purpose | Called by |
|---|---|---|
| `Main.gs` | `doPost` entry + RPC dispatch + `withLock` helper | Web app |
| `Auth.gs` | Verifies the Google ID token and checks `_allowlist` | `dispatch` |
| `Schema.gs` | Reads `_meta`, validates + coerces row values | `insert`, `insertMany`, `update` |
| `Table.gs` | CRUD helpers against data sheets | `dispatch` |
| `Provision.gs` | Creates tables and populates `_meta`/`_allowlist` from a declarative spec | `dispatch` (op: `provision`) |
| `Bootstrap.gs` | One-time `bootstrap()` runner — creates `_meta` and `_allowlist` sheets | You (from the editor) |
| `Test.gs` | `runSmokeTest` — CRUD sanity check that bypasses auth | You (from the editor) |

Reads (`select`, `schema`) skip the script lock; mutations
(`insert`/`insertMany`/`update`/`delete`/`provision`) acquire it with a 10 s timeout.

## OAuth scopes (what Google asks you to authorize)

The manifest requests two scopes — both deliberately minimal:

| Scope | Google's consent-screen label | Why we need it |
|---|---|---|
| `spreadsheets.currentonly` | *"See, edit, create, and delete this spreadsheet only"* | CRUD on the single container spreadsheet — **not** your other sheets. |
| `script.external_request` | *"Connect to an external service"* | One outbound HTTPS call to `oauth2.googleapis.com/tokeninfo` to verify a Google ID token, cached for up to an hour per token. No user data leaves the script. |

`spreadsheets.currentonly` only works because this is a **container-bound**
script (you opened the editor via Extensions → Apps Script on the sheet).
If you ever move the script to a standalone project, you'd have to switch
to the broader `spreadsheets` scope and pair it with `openById()` — don't
do that unless you need it.

If you change the manifest, Apps Script forces you to re-authorize on the
next run or redeploy. You can revoke the old authorization at
<https://myaccount.google.com/permissions>.

## Script properties

Set under **Project Settings (⚙) → Script properties**.

| Property | Required for | Value |
|---|---|---|
| `OAUTH_CLIENT_ID` | every request | OAuth 2.0 Client ID (ends in `.apps.googleusercontent.com`) |
| `OWNER_EMAIL` | `db.provision()` | single admin email; non-matching callers get `unauthorized` |

`OWNER_EMAIL` is optional at first — you can skip it if you only want to
manage `_meta` by hand. But if any call to `provision` comes in without it
set, the backend responds `misconfigured`.

## One GCP project per app

Create a **new Google Cloud project for each SheetsDB-backed app** (e.g.
`family-expenses`, `chores-tracker`) rather than reusing one generic
`sheetsdb` project across all of them. The consent screen is configured
per-project and is what every signed-in user sees — matching app name +
logo + support email to the actual app is worth the 5-minute cost of a
new project. You also get:

- **Independent verification status.** If one app ever outgrows Testing
  mode and needs Google's verification, it doesn't entangle the others.
- **Independent test-user list.** Each app's testers match that app's
  audience.
- **Clean isolation.** Deleting a project cleanly nukes one app's OAuth
  without touching anything else.

Each SheetsDB app already has its own spreadsheet + Apps Script + `OAUTH_CLIENT_ID`
script property. Project-per-app keeps that mental model symmetric.

## OAuth consent screen

First time in each project. In Google Cloud Console → **APIs & Services
→ OAuth consent screen**:

- **User type**: External.
- **App name**: the **actual app name users will see on the consent
  prompt** (e.g. `Family Expenses`) — not `sheetsdb`.
- **User support email**: yours.
- **Developer contact**: yours.
- **Scopes**: none beyond the default (Google Identity gives us email +
  profile for free).
- **Test users**: add everyone who will sign in while the app is in "Testing"
  mode. Apps in Testing can only be used by listed test users; to remove the
  restriction you'd need to publish, which requires going through Google's
  verification — usually overkill for a private app.

## Authorized JavaScript origins

On the OAuth client ID, **Authorized JavaScript origins** must list every
origin your frontend will run from. Common ones:

- `http://localhost:5173` (Vite dev server)
- `http://localhost:3000` (Next.js / CRA dev)
- `https://<user>.github.io`
- `https://<your-custom-domain>`

Missing an origin → the GIS popup silently fails and the library throws
`unauthorized: sign-in prompt dismissed: unregistered_origin`.

## Deploying and updating

**First deploy**: **Deploy → New deployment → ⚙ → Web app → Execute as: Me,
Who has access: Anyone.** Copy the `/exec` URL.

**Updating the code**: **Deploy → Manage deployments → ✎ (edit the existing
one) → Version: New version → Deploy.** Editing (not creating a new
deployment) keeps the `/exec` URL stable.

If you ever create a *new* deployment (vs. editing the existing one), the
URL changes and every consumer has to be updated.

### Upgrading the backend (1.0.0 → 1.1.0)

Version 1.1.0 adds a server-side guard that blocks the RPC API from
reaching system sheets (`_meta`, `_allowlist`, any `_*` name). To roll
the upgrade out:

1. In the Apps Script editor, replace the contents of `Main.gs` and
   `Provision.gs` with the latest from
   [`apps-script/`](../apps-script).
2. **Deploy → Manage deployments → ✎ → Version: New version → Deploy.**
   Editing keeps the `/exec` URL stable — don't create a new
   deployment.
3. No spreadsheet data changes. `_meta` and `_allowlist` are unchanged
   on disk; only the API layer is restricted.
4. Hit `GET /exec` in a browser — the health-check JSON should now
   report `"version": "1.1.0"`.

After redeploy, any client (old or new) that calls
`select`/`insert`/`update`/`delete` against a `_*` table receives
`unauthorized`. Old `0.2.x` clients still work for normal tables —
upgrading the npm package is recommended but not required. See the
["Migration: upgrading from 0.2.x"](../client/README.md#migration-upgrading-from-02x)
section in the client README for the consumer-side steps.

### Upgrading the backend (1.1.0 → 1.2.0)

Version 1.2.0 teaches `select` to interpret operator clauses
(`eq`/`ne`/`gt`/`gte`/`lt`/`lte`/`like`/`in`/`nin`) inside the existing
`where` field. The wire format is unchanged — operator clauses are nested
objects on the same `where` body. To roll out:

1. In the Apps Script editor, replace the contents of `Table.gs` and
   `Test.gs` with the latest from
   [`apps-script/`](../apps-script). No manifest or scope change.
2. **Deploy → Manage deployments → ✎ → Version: New version → Deploy.**
   Editing keeps the `/exec` URL stable.
3. Hit `GET /exec` in a browser — the health-check JSON should now
   report `"version": "1.2.0"`.

Old clients (`0.3.x` and earlier) still work — they only emit primitive
`where` clauses, which the new backend continues to honor. Upgrading the
npm package to `0.4.0+` unlocks the new operator vocabulary; see
["Migration: upgrading from 0.3.x"](../client/README.md#migration-upgrading-from-03x)
in the client README.

### Upgrading the backend (1.4.0 → 1.5.0)

Version 1.5.0 adds two things:

- **`insertMany`** — `{ idToken, op: "insertMany", table, rows }` inserts 1 to
  2,000 rows in one write and returns them. If any row is invalid, nothing is
  written, and the error names the row and column
  (`rows[3]: missing required field: x`). `shareWith` is not supported.
- **A token cache** — the `tokeninfo` response is cached for up to an hour,
  keyed by a SHA-256 hash of the token, so repeat requests skip that call.
  Every check, including `_allowlist`, still runs on each request, so removing
  someone from `_allowlist` takes effect at once.

To roll out:

1. In the Apps Script editor, replace the contents of `Main.gs`, `Table.gs`,
   `Schema.gs`, `Auth.gs` and `Test.gs` with the latest from
   [`apps-script/`](../apps-script). No manifest, scope or `_meta` change.
2. Run `runInsertManyTest` and `runTokenCacheTest` from the editor. Both
   should log `0 failed`.
3. **Deploy → Manage deployments → ✎ → Version: New version → Deploy.**
   Editing keeps the `/exec` URL stable.
4. Hit `GET /exec` in a browser — the health-check JSON should now
   report `"version": "1.5.0"`.

Existing clients keep working. To roll back, go to **Deploy → Manage
deployments → ✎**, select the previous version and deploy.

### Upgrading the backend (1.5.0 → 1.5.1)

Version 1.5.1 stores client strings as text. Before, a string starting with
`=` became a live formula, which could read other tabs (including
`_allowlist`) or send cell contents to an outside address.

`insert`, `insertMany`, `update`, `share` and `unshare` now add an apostrophe
in front of any string that starts with `=`, `+`, `-`, `@` or `'`, with or
without spaces before it. Sheets treats the apostrophe as "this is text", and
`select` returns the string without it. One side effect: in a `string` column,
values like `-5` or `+31612345678` now stay strings instead of becoming
numbers.

To roll out:

1. In the Apps Script editor, replace the contents of `Main.gs`, `Table.gs`
   and `Test.gs` with the latest from [`apps-script/`](../apps-script). No
   manifest, scope or `_meta` change.
2. Run `runTextStorageTest` from the editor. It should log `0 failed`. **If
   anything fails, don't deploy.**
3. **Deploy → Manage deployments → ✎ → Version: New version → Deploy.**
   Editing keeps the `/exec` URL stable.
4. Hit `GET /exec` in a browser — the health-check JSON should now
   report `"version": "1.5.1"`.

Existing clients keep working.

**Look for old formulas right after upgrading.** The upgrade doesn't remove
formulas that a client stored earlier. The next `update`, `share` or `unshare`
of such a row replaces the formula with its current result, so a leaked value
stays in the cell but the formula that caused it is gone. In each data sheet,
turn on **View → Show → Formulas** and clear any you didn't add yourself.

**Rolling back can turn stored text into formulas.** Version 1.5.0 rewrites
the whole row without the apostrophe on every `update`, `share` and `unshare`,
so a stored `=…` string becomes live even if another field was changed. Before
rolling back, find and clear cells whose text starts with `=`, `+`, `-` or
`'=`. Then go to **Deploy → Manage deployments → ✎**, select the previous
version and deploy.

### "Who has access" — the Anyone vs. Anyone-with-Google trap

This is the most common setup failure. The dropdown has three values and
only one works for a browser-based frontend:

| Value | Behavior |
|---|---|
| **Only myself** | Only the deploying user can hit the endpoint — useless for a frontend. |
| **Anyone with a Google account** | Google gates the endpoint behind a session-cookie check *before* your `doPost` runs. Cross-origin `fetch` from a browser does not send cookies, so the request gets a 401 with an HTML error page — and because that error page is not served by your script, it has **no CORS headers**. Symptom: `Access to fetch at ... blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present`. |
| **Anyone** ← required | Unauthenticated HTTP reaches `doPost`. Your script handles auth itself via ID token + `_allowlist`. |

How to confirm which one is set without opening the editor:

```bash
# If "Anyone with a Google account", this returns 401 with HTML.
# If "Anyone", it returns 200 with JSON ({ok:false, error:"unauthorized"}).
curl -i -L -X POST '<your /exec URL>' -H 'Content-Type: text/plain' -d '{}'
```

Opening the URL in your browser is misleading because you're already
signed into Google — both settings will serve the `doGet` health check.
`curl` (no cookies) gives you the ground truth.

Fix: **Deploy → Manage deployments → ✎ → Who has access: *Anyone* → Version:
New version → Deploy.** URL stays the same.

## Running `bootstrap()` and `runSmokeTest`

Both are editor-only — they bypass auth. Select the function from the
dropdown, click **Run ▶**, check the execution log.

- `bootstrap()` — creates `_meta` and `_allowlist` with header rows. Seeds
  `_allowlist` with `Session.getActiveUser().getEmail()` if available.
  Idempotent.
- `runSmokeTest()` — inserts → selects → updates → removes a row in the
  `expenses` table. Assumes the table already exists (so run `provision`
  first, or create the sheet manually).

## Troubleshooting

**`unauthorized: table _meta is reserved (system table)`** (or
`_allowlist`, or any `_*` name) — expected. SheetsDB blocks the RPC
API from reaching system sheets entirely. Manage `_meta` and
`_allowlist` in the spreadsheet UI directly. See ["System
tables"](../README.md#system-tables) in the root README.

**`unauthorized: missing idToken`** — your frontend didn't call `db.signIn()`
before making a request, or the token was cleared (reload → must sign in
again; tokens are in-memory only).

**`unauthorized: audience mismatch`** — the OAuth Client ID in your frontend
doesn't match `OAUTH_CLIENT_ID` in Script Properties. They must be the same
string.

**`unauthorized: not in allowlist: x@example.com`** — add the email to
`_allowlist` (row, column A) or call `db.provision({ allowlist: [...] })`.

**`misconfigured: OAUTH_CLIENT_ID script property not set`** — step 5 was
skipped.

**`misconfigured: _meta sheet missing` / `_allowlist sheet missing`** — run
`bootstrap()` from the editor.

**`misconfigured: OWNER_EMAIL script property is not set`** — you called
`provision` but haven't set `OWNER_EMAIL`. Set it in Script Properties.

**`not_found: no such sheet: <table>`** — the table was deleted or never
created. Re-run `provision` with its schema.

**`busy: could not acquire lock`** — another mutation is in flight and took
longer than 10 s. Usually transient; retry.

**Browser error: `blocked by CORS policy: No 'Access-Control-Allow-Origin'
header is present`** — the deployment's *Who has access* is set to **Anyone
with a Google account** instead of **Anyone**. See ["Who has access" — the
Anyone vs. Anyone-with-Google trap](#who-has-access--the-anyone-vs-anyone-with-google-trap)
above.

**Requests time out silently** — Apps Script responds to cross-origin POSTs
with a 302 redirect to `googleusercontent.com`. Browsers follow it
automatically, but some corporate proxies strip the redirect. The client
sets `redirect: "follow"` explicitly; if you've wrapped fetch, make sure
you haven't overridden it.

## Adding a column to an existing table

Two ways:

**Via `provision` (recommended)**:

```ts
await db.provision({
  tables: {
    expenses: [
      { column: "id",        type: "string",   required: true, unique: true, default: "auto" },
      // ...all existing columns...
      { column: "paymentMethod", type: "enum:cash|card", required: false },  // NEW
    ],
  },
});
```

The backend appends the new column to the sheet's header row and adds a
`_meta` row for it. Existing rows get an empty cell for the new column — so
keep the new column `required: false` (or set a `default`), otherwise every
`update` will fail validation until you backfill.

**Manually**: edit the sheet header row and add a row to `_meta`. Both must
list the new column in the same position the sheet assigns it.

## Removing data, tables, or allowlist entries

`provision` is additive only by design. To remove things:

- **Delete a row**: `db.table("x").delete(id)` (normal op).
- **Clear a table**: select all and delete each row — or wipe the sheet in
  the spreadsheet UI.
- **Drop a table**: right-click the sheet tab → Delete. Then remove the
  `_meta` rows for it by hand.
- **Remove an allowlist entry**: delete the row from `_allowlist` by hand.

These are rare enough that hand-editing the sheet is fine.
