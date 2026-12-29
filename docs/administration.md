# Administration provider protocol v1

This prerelease contract lets a self-hosted app expose operator actions to Administration. The app owns its records,
authorization rules and mutations. Administration owns operator access, the approved capability list and the audit
journal. Both services authorize each operation. The app's public API and browser never receive the delegation key.

## Review a release offline

The [manifest schema](../contracts/administration-manifest-v1.schema.json) uses JSON Schema draft 2020-12.
The root validates the manifest that the provider serves. Its `$defs` also describe an `itemPage`, `change`,
`receipt` and the decoded `delegation` claims. The [gallery manifest](../contracts/administration-manifest-v1.json)
and [example exchanges](../contracts/administration-v1.json) describe a fictional exhibition calendar.

With the repository's locked Node dependencies installed, run these commands from the repository root.

```sh
node tools/administration-manifest.mjs gallery contracts/administration-manifest-v1.json
node --test tests/administration.test.mjs
```

The first command verifies the instance, structure, size and unique names and prints the SHA-256 digest.
Pass a previously approved digest as the last argument to verify the exact file. The checker works entirely offline.
Review the labels, consequences and operator permissions separately before approving the release.

Configure a distinct private HTTPS origin, approved manifest digest and a unique signing key per instance.
Store 32 to 64 random bytes encoded as Base64 in a secret manager. Expose the routes only to Administration.
Keep deployment addresses and credentials out of manifests. The JSON document has fixed fields and carries plain text.
A provider cannot designate a callback, change an HTTP method or supply executable UI.

## Requests

All routes are relative to `/internal/administration/v1`. Use UTF-8 JSON and a successful response of
HTTP 200 with `application/json`. Reject duplicate keys, unknown fields and unsupported versions.
Responses are limited to 512 KiB and 12 levels of nesting. The client follows no redirects.

| Method and path | Signed capability | Result |
| --- | --- | --- |
| `GET /manifest` | `manifest` | The unfiltered, stable manifest of the registered instance |
| `GET /resources/{resource}?q=` | `{resource}.read` | An `itemPage` for the current operator |
| `POST /resources/{resource}/actions/{action}` | `{resource}.{action}` | Apply a `change` and return its `receipt` |

Resource IDs must be unique in the manifest. Column keys and action IDs must be unique within their resource.
Each resource has 1–12 columns and 1–16 actions. There are at most 32 resources. The operation name `read`
is reserved. A grant for an action also needs the resource's read permission. The console shows the intersection
of the registered permissions, manifest and currently available actions.

Accept a search string of up to 100 characters and an opaque cursor of up to 512. Omit `cursor` from the first request. Append the non-null `nextCursor` from the previous page as a URL-encoded `cursor` parameter to continue. A page contains up to 100
distinct item IDs. Always send `nextCursor`, using `null` on the last page. An item's `values` must contain
exactly one string per declared column, each up to 2,000 characters. Its actions must be declared on that resource.
A provider may narrow availability at any time. Recheck it on every write. For interoperability with .NET,
apply text length limits in UTF-16 code units.

## Delegation and replay

Administration sends a fresh signed bearer JWT using HS256 for every request. Verify the signature with the
instance's key and restrict the accepted algorithm. Check the following claims against local configuration and
the **matched endpoint** before returning data or writing anything.

| Claims | Required values |
| --- | --- |
| `iss`, `azp` | Both equal `administration` |
| `sub` | The exact operator subject, checked against current access and revocations |
| `instance`, `aud` | The registered ID and its sole audience `administration:{instance}` |
| `jti`, `iat`, `nbf`, `exp` | A fresh nonempty UUID, equal issue and start times, expiry 45 seconds later. Check validity at request time |
| `capability` | The operation from the table above |
| `manifest_sha256` | Required on **every list and command**. Compare to the lowercase hex SHA-256 of the exact manifest response bytes |
| `request_id`, `body_sha256` | Required for commands. Match the request's UUID and the lowercase hex SHA-256 of its exact JSON bytes |

On discovery Administration compares the response bytes to its registered digest. Any change, even whitespace,
requires review. The signed digest on subsequent calls protects a rollout in which the provider changes between
discovery and execution. The fixtures contain example claims only. The manifest digest uses the file as stored,
without a trailing newline. The command example uses compact UTF-8 JSON in the field order shown. Real requests
must be hashed before parsing. Schema validation alone cannot verify signatures, identity, time or these bindings.

Require the current revision and a nonblank reason when `requiresReason` is true. Persist the mutation and
its idempotency record atomically. Bind the request ID to the operator, action, target, revision and payload.
Return the original applied receipt on an identical retry and reject a reused ID with changed inputs.
A timeout can happen after commit. Retry with the same request ID and body under a fresh delegation.

Use 400 for invalid input, 403 for denied operations, 404 for an unavailable resource and 409 for a stale
revision or conflicting retry. Return a receipt with `status` equal to `applied`, the matching `requestId`,
a short message and the resulting revision only after commit. Keep bearer tokens and personal content out of logs.

## Operator forms

An action may declare 1–12 `fields`. Each has a unique `key`, plain-text `label`, `required` boolean,
`type` of `text`, `textarea` or `datetime`, and `maxLength` of 1–2000. Times have a bound of 35 and
must use UTC with the Z designator. The combined bounds cannot exceed 4000 UTF-16 units. The change
includes a flat string map `values` for these fields. Omit the map entirely for actions without fields.
Bind the full request body to the signature and replay receipt. Reject unknown keys and validate the
business rules on the provider. Fields are unsuitable for credentials, evidence, uploads or scripts.

## Optional Support destination

Ship matching runtime and browser releases to the API and worker before opting in. The following
section is part of the app server configuration. Do not bundle it in the web app.

```json
{
  "AdministrationSupport": {
    "Enabled": true,
    "Origin": "https://operations.internal.example.org",
    "ServiceKey": "REPLACE_WITH_A_DEDICATED_RANDOM_BASE64_KEY",
    "ItemKinds": ["post", "space"]
  }
}
```

Use a different 32–64 byte secret per instance, encoded as Base64 on one line without whitespace. Configure the same ID and list of kinds in the
private Administration queue. Use an empty list for bug reports only. The built-in decision
adapter accepts canonical lowercase nonzero UUIDs. This applies to titles, collections, posts,
Spaces, comments, simulations and pages where the product supplies the corresponding adapter.
Profile and agent cases use the separate Accounts integration and cannot be configured here.

The browser keeps a submission ID across retries until the person edits the report. Send that same nonzero
UUID in `Idempotency-Key` when retrying `POST /api/reports`. The runtime passes it to Accounts as
`requestId` for profiles and agents so a retry keeps its identity when forwarded. Direct callers can set
`Report.RequestId`. Omitting it preserves the existing request shape but gives no retry guarantee.

Two more settings of this section are off unless the installation turns them on.

| Setting | What it does |
|---|---|
| `SendCopies` | Sends what a reviewer needs to decide: the link, text, context and pictures of a reported item, and the page, browser, log and picture of a bug report. Support keeps the copy apart from the conversation, only for the people of the queue. |
| `AllowPrivateHttp` | Accepts an `http` origin. Only inside a cluster whose network policy admits nobody but the apps, as for `Accounts:ApiUrl`. |

Without `SendCopies` a reported item goes to Support as its kind, ID, version, title and author, with the category and
reason of the report and the ID of the person who sent it. Bug reports go with the subject, version and description. The updated client avoids taking
screenshots or reading browser logs in this mode. The server drops additional diagnostic fields even for older
clients. Ordinary reports require an authenticated member, a visible version and a successful
independence check. Accounts receives no item text or reason on this path. A timeout never reroutes
the complaint to the previous mailbox. Unmigrated kinds still follow the existing Accounts path.

A separate worker checks Support every five seconds, including while billing or erasure is busy.
On a transient database failure it retries the entire page with a fresh adapter and context. It validates the epoch, positions, identifiers
and kinds before applying a page. PostgreSQL replicas recheck the cursor under a transaction lock
before applying visibility. Acknowledgments follow the saved cursor. A lost acknowledgment is
retried. A separate content database still requires idempotent updates and recovery testing.
Reconcile prior decisions under a write freeze before switching sources or rolling back. Verify every
public surface and pause the release if any hidden item becomes visible.

### Verify a reference privately

Only a host with `MapReports`, `AdministrationSupport:Enabled=true` and a nonempty item list maps
`POST /internal/support/v1/{instance}/verify-item`. Deny `/internal/` at the public edge. Permit the
private Administration service alone, over TLS outside a cluster. Send the matching one-line `X-Instance-Key` and no
queries, browser headers, cookies, bearer tokens or custom product credentials. Strip extra `X-`
headers at the private proxy. This route allows only the instance key, request ID, real IP and
standard forwarded and original host, address, port, scheme and prefix headers.

The service authenticates the acting reviewer and checks their grant before sending JSON (up to 4096
bytes). Resolve a trusted reference in the staff workflow. Never accept item identity, version or owner
from a guest as authoritative. Example request and response for a host supporting `post` follow.

```json
{"kind":"post","itemId":"af9c83bc-e7ec-474a-aa76-38c68e79d42b","reviewer":"staff-subject"}
```

```json
{"kind":"post","itemId":"af9c83bc-e7ec-474a-aa76-38c68e79d42b","version":"revision-3","author":"workspace/ws_team"}
```

The runtime verifies the exact lowercase UUID and kind, checks the product's current visibility for
that reviewer and asks Accounts for independence. A personal author is a subject. Workspace authors
use `workspace/` and the external workspace ID. The response is private, uncached and limited to those
four fields. Product text, pictures and URLs stay in the app. Profiles and agents use Accounts.
An installation with one reviewer (`Support:SoleReviewer` in Administration) adds `"sole":true`. Then the
reviewer's own items are answered too, because nobody else is there to decide about them.
A missing or ineligible item or denied request returns 404. An unavailable independence service returns
503. Treat any failure or changed identity or revision as a stop condition. A lookup never files a report
or changes visibility.

`IReportableContent.CopyForReviewAsync` delegates to `CopyAsync` by default. Products whose public
reporting address uses a link token can override this method to resolve a current public link internally
and apply the same checks. Keep the token private. Never enable direct ID access on the public report path.
