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

Payloads carry ids only: never message text, run errors, names, emails or secrets. Each event is `actortype: system`, `actorid: cadre`; the Cadre person or agent behind it is `data.actor` as `{ type, id }`. One exception (Admetos ADR 0019): when an Admetos agent's first call to `/rpc/mcp` provisions its bot, the API publishes that `agent.created` at once as the agent (`actortype: agent`, `actorid` its Admetos agent id), attaching the token the agent just presented in the `admetos-agent-token` header. It does so only with at least 10 seconds left on the token, and keeps the token in memory for that request alone; the outbox never stores it. If the token is too close to expiry, or the bus refuses it or is unreachable, the row goes back to the outbox untried and the drain sends it as `system`, as above.

### Shared model

Every event names its record with a URN, `urn:admetos:cadre:<kind>:<id>`, as the envelope's `subject`, and carries the record's card as `data.object` and related records as `data.links`. The manifest declares the kinds:

| Kind | Is | Card | Links |
|---|---|---|---|
| `bot` | agent | `status: active` on creation | `from` the parent bot, when spawned; `same_as` `urn:admetos:govern:agent:<id>` when an Admetos agent's token made it |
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

## Person and agent tokens

With Sign in with Admetos on, `/rpc/mcp` also takes Admetos access tokens, verified offline: ES256 against the issuer's keys (read through discovery and cached), `typ: at+jwt`, the configured issuer, `urn:admetos:app:cadre` as the only audience, a lifetime of at most five minutes, and no `act` delegation. Any token that fails a check is refused with 401; a token whose scopes grant nothing in Cadre is refused with 403. `cdr_at_` tokens are unchanged. Verification sits behind the provider-neutral `ExternalTokenVerifier` port in `@cadre/adapter-kit`; the Admetos adapter is in `@cadre/auth`.

`context:read` gives read access and `context:write` adds the tools that act, the same split as `cadre:read` and `cadre:execute`.

- **A person's token** (an Admetos org member's client, through the org's MCP gateway) acts as that member: the Cadre account signed in with the same Admetos subject, in a space of an organization linked to the token's org. A person who never signed in to Cadre with that org gets 403. The token's org role never adds Cadre permissions.
- **An agent's token** (`sub` = `agent:<id>`, `org.role` = `agent`) acts as a Cadre bot keyed by the Admetos agent id. The first token provisions it in the default space of the oldest organization an owner of that Admetos org signed in to, owned by that owner, with nothing beyond what every new bot gets. Until such an owner has signed in, agent tokens get 403. An agent can read its own profile, conversation and runs (`cadre_agent_me`, `cadre_agent_messages`, `cadre_agent_runs`) and nothing else, so the manifest asks only `context:read` for agents.

Sign-in now also records the `org.role` of the ID token on the linked organization. Apply migration `20261207140000_admetos_agents` before the API.

## Events Cadre consumes

Optional. With Sign in with Admetos and the event bus on, and `ADMETOS_WEBHOOK_SECRET_KEY` set (32 random bytes, base64), Cadre consumes nine types, so it acts at once rather than when a five-minute token expires:

| Type | What Cadre does |
|---|---|
| `com.admetos.govern.agent.status_changed` | Any status but `active` pauses the agent's bot. |
| `com.admetos.govern.agent.deleted` | Pauses the agent's bot for good. |
| `com.admetos.accounts.member.removed` | Ends the person's access in every organization linked to the Admetos org: their membership of other people's organizations (and its spaces) is deleted, their own organization is unlinked (person tokens for that org stop reaching it, and its agents lose their home there), and their Admetos sign-in sessions end. Invitations they sent stay. |
| `com.admetos.accounts.member.role_changed` | Updates the role mirrored on their own linked organization. Cadre's own roles never change. |
| `com.admetos.accounts.organization.deleted` | Ends the workspace's access: every organization linked to it is unlinked (person tokens reach nothing, agent tokens are refused), its agents' bots are paused and their active runs cancelled, its members' Admetos sign-in sessions end, and the memberships it granted in someone else's organization are deleted. Organizations, owners and work stay. |
| `com.admetos.accounts.installation.removed` | When `appId` is `cadre`, the same as a deleted workspace, except that memberships stay. Another app's removal is ignored. |
| `com.admetos.accounts.agent.revoked` | Pauses the agent's bot for good and cancels its active runs. Govern reporting the agent active again does not lift it. The revocation is kept in `admetos_agent_blocks` even when no bot exists yet, so a token issued before it cannot provision one, and a person resuming the bot does not lift it, nor does a later workspace end replace the reason. A revocation that arrives after the workspace was unlinked still pauses the bot, and the bot cannot be resumed while the block holds, whatever pause it carries. Govern's `agent.deleted` is kept the same way. |
| `com.admetos.accounts.person.erased` | Erases Cadre's copy of the person: their name reads "Former member", their email and picture are replaced, every other sign-in method and every session is deleted, the Admetos link keeps only its key (no ID token or tokens, so a late token reaches a suspended account), invitations sent to their address are withdrawn, the memberships that org granted them in someone else's organization end, the account is suspended, and runs they started are cancelled, as for an account an administrator suspends. Their own organizations and work stay. It is kept in `admetos_erased_accounts` even when Cadre held no copy yet, so a sign-in already under way opens nothing and the copy it made, with any tokens its callback stored, is erased. Pending password reset tokens and one-time codes for their exact address go too. |
| `com.admetos.accounts.signing_key.retired` | Records the key in `admetos_retired_signing_keys` for the whole deployment. From then on a token it signed is refused, whatever the cached key set still holds: an MCP bearer token with 401, a back-channel logout token with 400, and a sign-in whose ID token it signed opens no session and links nothing. A token without a key id is refused too. |

Membership changes apply newest first, whatever order they arrive in. Accounts stamps `membershipVersion` on both events and on a token's `org` claim, and Cadre keeps the newest version it applied per (issuer, org, account) in `admetos_membership_marks`, a row with no foreign key that outlives the membership. An older change, or an unstamped one once a stamped change applied, is recorded and ignored (`stale`); a removal of someone Cadre has not seen yet still sets their mark. A sign-in whose ID token is older than the mark links nothing and opens no session, and a person token older than it reaches nothing. A token never moves the mark. The rule is `membershipChangeApplies` in `@cadre/adapter-kit`.

Membership and lifecycle changes are written to the admin audit log with the actor `admetos`. A workspace's deletion or Cadre's removal is kept in `admetos_org_ends`, with the Cadre organizations it unlinked, so a deletion that follows a removal still ends the memberships the workspace granted, and a sign-in whose ID token was issued before it links nothing and opens no session, so a callback already under way cannot undo it. Apply migrations `20261218100000_admetos_retired_signing_keys`, `20261218100500_admetos_lifecycle_markers` and `20261218100600_bot_admetos_org` before the API. The last records on each outside agent's bot the Admetos org it was provisioned for, so the agent's events still reach it after its organization links to another workspace or none. The translation from Admetos payloads to Cadre's provider-neutral `ExternalMembershipChange` is in the adapter; a payload that names another org than the envelope's, or another person than its subject, is acknowledged and ignored.

- The API keeps one bus subscription per type for every linked org (`POST /v1/subscriptions` with an `events:subscribe` machine token), now and every 10 minutes. Each signing secret is returned once; Cadre seals it with the key (AES-256-GCM) in `admetos_subscriptions`. A subscription whose secret Cadre no longer holds is deleted and made again.
- Deliveries arrive at `https://<cadre-api-origin>/api/admetos/events` (override with `ADMETOS_EVENTS_WEBHOOK_URL`, HTTPS only). Each is checked against the org's secrets (`admetos-signature`, HMAC-SHA256, five-minute window) and refused with 401 otherwise, then recorded in `admetos_inbound_events` in the same transaction that applies it, so a redelivery is a no-op.
- A status other than `active`, or a deletion, pauses the agent's bot and cancels its active runs. A paused bot answers its agent's tokens with 403 and runs nothing.
- Reactivation in Govern never resumes the bot. Its owner resumes it in Cadre (`bots.resume`); a deleted agent's bot stays marked deleted.

## Connected apps

Optional and off by default. With it on, an organization linked to an Admetos org connects apps (GitHub, Gmail, Notion and the rest) once, in its Admetos account, and Cadre's agents use them from there (Admetos ADR 0035). Cadre never holds the app's credentials. Organizations that are not linked keep using Composio exactly as before.

### Enable

1. Set `ADMETOS_CONNECTIONS_URL` (the connections service origin, HTTPS) on the API and the worker. It authenticates as the same confidential client sign-in uses, so it reads `ADMETOS_CLIENT_ID`, `ADMETOS_CLIENT_SECRET` and `ADMETOS_ISSUER`. Without all of them nothing changes.
2. An org owner or admin installs Cadre in their Admetos org (the manifest declares `connections:read` and `connections:use`) and grants Cadre the connections it may use.

### How it works

For a space whose organization is linked (see [How it works](#how-it-works)), the plugin catalog lists the org's toolkits from Admetos, and an app counts as connected when Admetos says Cadre may use it. Connecting an app that is not yet connected opens the org's connections page in Admetos rather than an OAuth window. Disconnecting it in Cadre only stops Cadre using it; the connection belongs to the org and is removed in Admetos.

Tools are listed and run through the connections service with a machine token (client credentials with `org`, `resource=urn:admetos:connections`, `scope=connections:read connections:use`), cached until 30 seconds before it expires. Every call times out after 15 seconds.

For a linked organization, the Composio connector answers every account call itself (an empty catalog, no tools, a refusal to connect or run), so nothing about that organization reaches Composio. The shared app directory Composio serves has no account in it and still loads. Only connections owned by the org are used; connections a person owns in Admetos are not yet available to Cadre.

The provider sits behind the same `ManagedConnectorProvider` port as Composio and Pipedream (`packages/adapters/src/admetos-connections.ts`), and its tests run against a fake connections service, offline.
