/**
 * Bearer tokens another identity provider signs for Cadre's API and MCP
 * endpoint. The port is provider-neutral: an adapter (Admetos today) verifies
 * the token offline and translates it into one of these principals, and Cadre
 * never sees the provider's claims, scopes or key handling.
 *
 *   - A person acts as the Cadre member whose linked account
 *     (`providerId`, `accountId`) matches, in the spaces of organizations linked
 *     to `orgId` under `issuer`.
 *   - An agent is a Cadre bot keyed by (`issuer`, `agentId`), provisioned on
 *     first use. It is never a member. `expiresAt` (epoch ms) is when the token
 *     it presented stops being valid, so a caller holding that token for a
 *     follow-up knows how long it may.
 *
 * `access` is what the token may do here, already narrowed by the adapter:
 * `read` reaches Cadre's read routes, `execute` adds sending and stopping.
 */
export type ExternalAccess = "read" | "execute";

export type ExternalPrincipal =
  | {
      kind: "person";
      issuer: string;
      orgId: string;
      providerId: string;
      accountId: string;
      access: ExternalAccess;
      /** The token's place among membership changes; absent when the provider stamps none. */
      membershipVersion?: number;
    }
  | {
      kind: "agent";
      issuer: string;
      orgId: string;
      agentId: string;
      name: string;
      access: ExternalAccess;
      expiresAt?: number;
    };

/** Verify a bearer token, or throw ExternalTokenError. */
export type ExternalTokenVerifier = (token: string) => Promise<ExternalPrincipal>;

export class ExternalTokenError extends Error {
  constructor(
    readonly status: 401 | 403 | 503,
    message: string,
  ) {
    super(message);
    this.name = "ExternalTokenError";
  }
}

/** The Cadre OAuth scope string that grants the same routes as `access`. */
export function externalAccessScope(access: ExternalAccess): string {
  return access === "execute" ? "cadre:read cadre:execute" : "cadre:read";
}

export type ExternalOrgRole = "owner" | "admin" | "member";

/**
 * What an identity provider says changed about a person in one of its orgs,
 * translated by its adapter. The person is named the way a person token names
 * them (`providerId`, `accountId`), so the same Cadre account is found.
 *
 *   - `removed`: the person left the org or was removed. Cadre ends their access
 *     to every organization linked to it.
 *   - `role_changed`: the provider's role, as Cadre mirrors it. It never widens
 *     what Cadre grants by its own rules.
 */
export type ExternalMembershipChange = {
  issuer: string;
  orgId: string;
  providerId: string;
  accountId: string;
  /** Orders this change against others for the same person; see membershipChangeApplies. */
  membershipVersion?: number;
} & ({ kind: "removed" } | { kind: "role_changed"; role: ExternalOrgRole });

/** A membership version as a provider stamps it: a safe integer of at least 1, else absent. */
export function readMembershipVersion(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : undefined;
}

/**
 * Membership changes apply newest first, whatever order they arrive in. Cadre
 * keeps the newest version it admitted per (issuer, org, account) as a mark
 * that outlives the membership; a change, a sign-in or a person token applies
 * only when its version is not older than the mark. Once a stamped change
 * applied, an unstamped one is older.
 */
export function membershipChangeApplies(
  mark: number | undefined,
  version: number | undefined,
): boolean {
  if (version === undefined) return mark === undefined;
  return mark === undefined || version >= mark;
}
