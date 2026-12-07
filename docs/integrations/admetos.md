# Sign in with Admetos

Optional hosted sign-in. Local email and password stay the default; nothing here is required to run Cadre.

Admetos is a standard OpenID Connect issuer. Cadre reads endpoints from the issuer's discovery document, signs in with the authorization code flow and PKCE, and takes identity from the issuer's userinfo endpoint. Accounts are keyed by a hash of issuer and subject, never by email, and only verified emails register. Pointing `ADMETOS_ISSUER` at another OIDC issuer keeps working.

## Enable

1. Register Cadre from its manifest at `https://<cadre-origin>/.well-known/admetos-app.json` (served only on HTTPS installs), or by hand as a confidential client with the exact redirect `https://<cadre-api-origin>/api/auth/oauth2/callback/admetos`, `client_secret_post`, and the scopes `openid profile email org:read offline_access` (plus `events:publish` for the [event bus](#event-bus)).
2. Set on the API:
   - `AUTH_PROVIDER=admetos`
   - `ADMETOS_CLIENT_ID` and `ADMETOS_CLIENT_SECRET`
   - `ADMETOS_ISSUER` (optional; defaults to `https://accounts.admetos.org`, must be an HTTPS origin)
3. Restart the API. The login page shows Continue with Admetos; password sign-up, reset and change are disabled. Native mobile sends people to the web app to sign in.

`AUTH_PROVIDER=admetos` and `AUTH_PROVIDER=convex-company-os` are exclusive. Company OS workspace connections are independent of either and keep working.

## Sign-out

Signing out of Cadre continues to the issuer's `end_session_endpoint`, when discovery has one, and returns to `/login`. Admetos ends Cadre sessions through back-channel logout at `https://<cadre-api-origin>/api/auth/admetos/backchannel-logout`: the sessions its `sid` opened, or every session of the user when it names only a subject. Both are declared in the manifest; apply migration `20261207120000_admetos_backchannel_logout` before the API.

## Event bus

Optional and off by default. With it on, Cadre publishes three domain events to the Admetos event bus for organizations linked to an Admetos org:

| Type | When | `data` |
|---|---|---|
| `com.admetos.cadre.run.completed` | An agent finished a run | `runId`, `agentId`, `threadId`, `spaceId`, `actor` |
| `com.admetos.cadre.run.failed` | A run failed or expired | `runId`, `agentId`, `threadId`, `spaceId`, `actor` |
| `com.admetos.cadre.agent.created` | An agent was created, by a person or by another agent | `agentId`, `spaceId`, `parentAgentId` (when spawned), `actor` |

Payloads carry ids only: never message text, run errors, names, emails or secrets. Each event is `actortype: system`, `actorid: cadre`; the Cadre person or agent behind it is `data.actor` as `{ type, id }`.

### Shared model

Every event names its record with a URN, `urn:admetos:cadre:<kind>:<id>`, as the envelope's `subject`, and carries the record's card as `data.object` and related records as `data.links`. The manifest declares the kinds:

| Kind | Is | Card | Links |
|---|---|---|---|
| `bot` | agent | `status: active` on creation | `from` the parent bot, when spawned |
| `conversation` | thread | | |
| `routine` | work | | |
| `run` | run | `state: succeeded` or `failed` | `part_of` its conversation, `about` its bot, `from` its routine when a routine started it |

Cards follow the payload rule above, so their titles are the kind's word (`Agent`, `Run`), never a name. Computers are not declared: a machine is none of the shared kinds.

Each declared URL is `https://<cadre-api-origin>/api/admetos/o/<kind>/{id}`. It sends a signed-in person to the record in the web app, in the space it lives in (`?space=` selects it), when the record is theirs; anyone else lands on `/app` and a signed-out visitor on `/login`, so the answer is the same for a missing record and someone else's.

### Enable

1. Apply migration `20261207130000_admetos_event_outbox`.
2. Set `ADMETOS_EVENTS_URL` (the bus origin, HTTPS) on the API and the worker. The bus authenticates as the same confidential client sign-in uses, so it reads `ADMETOS_CLIENT_ID`, `ADMETOS_CLIENT_SECRET` and `ADMETOS_ISSUER` (default `https://accounts.admetos.org`). Without all of them nothing is written or scheduled.
3. An org owner or admin installs Cadre in their Admetos org. The manifest declares `events:publish` and the three types above.

### How it works

An organization is linked at Sign in with Admetos: the account's personal organization records the issuer and the `org` of the verified ID token, and each sign-in replaces it. Only linked organizations under the configured issuer publish.

The write that makes the change also writes a row to `admetos_event_outbox` in the same transaction, so an event is recorded if and only if the change commits. The worker (or the API, with `WAKEUP_DRIVER=memory`) drains the outbox every few seconds. Publishing never blocks or fails the change.

For each org the drain asks the issuer for a machine token (client credentials with `org`, `resource=urn:admetos:events`, `scope=events:publish`), caches it until 30 seconds before it expires, and posts the CloudEvents envelope to `/v1/events`. Every call times out after 10 seconds. Outages are retried after about 30 seconds, 2 minutes and 10 minutes, then the event is dropped and logged. A refusal from the token endpoint (for example, Cadre is not installed in that org) drops the event, is logged, and is remembered for 5 minutes. Event ids are a ULID layout of the change time and a SHA-256 of its source row, so a retry is idempotent on the bus.

## Agent tokens

With Sign in with Admetos on, `/rpc/mcp` also verifies Admetos agent tokens offline: ES256 against the issuer's keys (read through discovery and cached), `typ: at+jwt`, the configured issuer, `urn:admetos:app:cadre` as the only audience, a lifetime of at most five minutes, and the agent marks (`sub` = `agent:<id>`, `org.role` = `agent`). A person's token, or any token that fails a check, is refused with 401. `cdr_at_` tokens are unchanged.

A verified agent token is then refused with 403: Cadre accounts are personal, so an Admetos org can link to several of them and none is the org's shared space. Until that mapping exists the manifest declares no `auth.agents`, and Admetos mints no agent tokens for Cadre.
