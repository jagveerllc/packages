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
