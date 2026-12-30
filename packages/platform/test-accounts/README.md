# test-accounts

A stand-in for Accounts and its sign-in, for the end-to-end tests and local development of every app. It answers what an
app's web page and server ask of Accounts, keeps everything in memory and has no dependencies. It comes with
`@jagveerllc/platform`, so an app's tests always meet the Accounts that its version of the packages expects. It signs anyone in
without a password, so it only redirects to `localhost` and must never be reachable by others.

## Start it

With Docker Compose, from the web app's installed packages (`npm ci` there first):

```yaml
services:
  accounts:
    image: node:22-alpine
    command: ['node', '/accounts/server.mjs']
    environment:
      APP: caxadia
      PUBLIC_URL: http://localhost:8081
      FEATURES: long_form,team_publishing,agent_members,ai
      LIMITS: '{"members": null}'
    volumes:
      - ./spa/caxadia/node_modules/@jagveerllc/platform/test-accounts:/accounts:ro
    ports:
      - '127.0.0.1:8081:8080'
    healthcheck:
      test: ['CMD', 'wget', '-qO-', 'http://127.0.0.1:8080/test/health']
      interval: 2s
      retries: 30
```

Or beside a server started from source, in the web app's folder:
`PORT=8081 APP=caxadia node node_modules/@jagveerllc/platform/test-accounts/server.mjs`.

| Variable        | Default                   |                                                                                                                                    |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `APP`           | `caxadia`                 | The app: the browser's client ID, the audience of its tokens and the product in every call. The service client is `<app>-service`. |
| `PORT`          | `8080`                    |                                                                                                                                    |
| `PUBLIC_URL`    | `http://localhost:<PORT>` | Its address in the browser, which is also the issuer.                                                                              |
| `CLIENT_SECRET` | `test-only`               | The service client's secret.                                                                                                       |
| `FEATURES`      | none                      | What every new workspace's plan includes, separated by commas.                                                                     |
| `LIMITS`        | `{}`                      | The limits of every new workspace's plan as JSON. `null` is unlimited.                                                             |

The discovery document names the issuer and the sign-in page at `PUBLIC_URL`, and the token and key addresses at the
host it was asked on. So a server in Compose reads `http://accounts:8080/.well-known/openid-configuration` and calls
`http://accounts:8080`, while the browser uses `http://localhost:8081`.

## What it answers

- **Sign-in**: a page with one field, **Username**. A new username makes a new person with a Personal workspace. The
  subject of `alice` is `sub-alice`, also after a restart, so a moderator's or curator's subject can be in the settings.
  Teams and changes are gone after a restart.
  Authorization code with PKCE, refresh tokens that work once, a session cookie, `prompt=login` and `prompt=none`,
  sign-out, and client credentials.
- **`/welcome`**: the page where someone who is signed in here chooses their handle and goes back to `return`. Everyone else
  has their username as their handle. It is the only page of the account center here.
- **`/v1`** for the app's service client, `<app>-service`: usage `reservations`,
  `workspaces`, `accounts/{sub}/workspaces`, `accounts/{sub}/settings`, agents, `entitlements`, `emails` and its `invitations`, `digests/recipients`,
  `profiles` with their follows and blocks, `profile-changes`, `pictures`, `account-deletions`, `reports`,
  `report-decisions`, `bug-reports`, `oauth/introspect`, and `commerce/` with everything of the marketplace.

Accounts' `docs/api.md` is the reference for all of it. Refusals are problem details with the same `code`. When Accounts
changes what an app can notice, change it here too.

## The test API

`/test` does what a person does in the account center. It needs no authentication. `{who}` is a username or a subject.

| Request                                                                                                              |                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /test/people` `{username, name, email, emailVerified, sub, handle, ready}`                                     | A person with a Personal workspace. Every field is optional. A known username answers that person. `"handle": null` makes one who hasn't chosen a handle yet, and `"ready": false` one whose tokens have no workspaces yet, as in the first seconds of a new account. |
| `GET`, `PATCH`, `DELETE /test/people/{who}`                                                                          | `PATCH` takes `name`, `email`, `emailVerified`, `ready` and the email choices `activity` (true or false) and `digest` (`daily`, `weekly` or null). `DELETE` deletes the account.                                                                                      |
| `POST /test/people/{who}/tokens`                                                                                     | Tokens without the browser.                                                                                                                                                                                                                                           |
| `DELETE /test/people/{who}/sessions`                                                                                 | Ends their sessions: the next refresh is refused.                                                                                                                                                                                                                     |
| `POST /test/teams` `{name, slug, owner, members: {who: role}}`                                                       | A Team.                                                                                                                                                                                                                                                               |
| `GET`, `PATCH`, `DELETE /test/workspaces/{id}`                                                                       | `PATCH` takes `name`, `slug`, `tier`, `features`, `limits`, `seats`, `paidThrough`, `validUntil`, `included` (false: the plan doesn't include the app), `suspended`, and `usage` (the quantity left, null without a limit).                                           |
| `PUT /test/workspaces/{id}/members/{who}` `{role}`, `DELETE` the same                                                |                                                                                                                                                                                                                                                                       |
| `GET`, `PATCH /test/profiles/{who}`                                                                                  | The card of a person, or by its ID of a Team or agent. `PATCH` takes `handle`, `name`, `bio`, `links` and `picture` (a JPEG in base64), as its owner would change them.                                                                                               |
| `PUT`, `DELETE /test/profiles/{who}/follows/{who}`, `/blocks/{who}`                                                  | A follow or block made in another app.                                                                                                                                                                                                                                |
| `GET /test/emails`, `/test/usage`, `/test/reports`, `/test/bug-reports`, `/test/requests`                            | What the app sent. `requests` has the last 1,000 calls to `/v1`.                                                                                                                                                                                                      |
| `PUT /test/outage` `{status, retryAfter, times}`, `DELETE` the same                                                  | `/v1` answers 503 (or `status`), until deleted or `times` calls long.                                                                                                                                                                                                 |
| `PUT /test/usage/release-next` `{times}`                                                                             | Releases the next reservations at once, as when they expire.                                                                                                                                                                                                          |
| `POST /test/connections` `{who, workspaceId, scope, resource, clientName, minutes}`, `DELETE /test/connections/{id}` | An assistant connected to the workspace, with its `token`.                                                                                                                                                                                                            |
| `POST /test/decisions` `{kind, itemId, hidden}`                                                                      | A moderator's decision. About a `profile` or an `agent` it hides all of theirs.                                                                                                                                                                                       |
| `POST /test/offers` `{resource, label, kind, amount, currency}`                                                      | Something for sale. `kind` is `sale` (the default), `monthly` or `yearly`, and `amount` is in cents.                                                                                                                                                                  |
| `PUT`, `DELETE /test/people/{who}/purchases/{resource}`                                                              | They paid, or were refunded.                                                                                                                                                                                                                                          |
| `PUT /test/people/{who}/seller` `{step}`                                                                             | What they still have to do before they can sell: `apply`, `review`, `attention`, `payouts`, or `ready` as everyone from the start.                                                                                                                                    |
| `GET /test/listings`, `PATCH /test/listings/{id}` `{state, reason}`                                                  | What people sell. `PATCH` is the operator's decision: `active` (approved), `rejected` or `suspended`.                                                                                                                                                                 |

A change of a name or plan raises the workspace's `v`, and tokens, claims and states always agree. A token the browser
already has keeps its old claim until it is refreshed, as with Accounts.
