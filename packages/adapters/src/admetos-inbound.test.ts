import { membershipChangeApplies, readMembershipVersion } from "@cadre/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { AdmetosTokenCache } from "./admetos-bus.js";
import {
  ACCOUNTS_AGENT_REVOKED,
  ACCOUNTS_INSTALLATION_REMOVED,
  ACCOUNTS_MEMBER_REMOVED,
  ACCOUNTS_MEMBER_ROLE_CHANGED,
  ACCOUNTS_ORGANIZATION_DELETED,
  ACCOUNTS_PERSON_ERASED,
  ACCOUNTS_SIGNING_KEY_RETIRED,
  ADMETOS_CONSUMED_EVENTS,
  type AdmetosConsumerConfig,
  type AdmetosInboundEnvelope,
  type AdmetosSubscriptionStore,
  admetosConsumerConfigFromEnv,
  admetosSecretAad,
  checkAdmetosSignature,
  ensureAdmetosSubscriptions,
  GOVERN_AGENT_DELETED,
  GOVERN_AGENT_STATUS_CHANGED,
  governAgentChange,
  handleAdmetosDelivery,
  openAdmetosSecret,
  parseAdmetosEnvelope,
  sealAdmetosSecret,
  signAdmetosDelivery,
} from "./admetos-inbound.js";

const key = Buffer.alloc(32, 7);
const config: AdmetosConsumerConfig = {
  eventsUrl: "https://events.example.com",
  issuer: "https://accounts.example.com",
  clientId: "cadre",
  clientSecret: "fixture-secret",
  secretKey: key,
  endpoint: "https://cadre.example.com/api/admetos/events",
};
const busEnv = {
  ADMETOS_EVENTS_URL: "https://events.example.com",
  ADMETOS_ISSUER: "https://accounts.example.com",
  ADMETOS_CLIENT_ID: "cadre",
  ADMETOS_CLIENT_SECRET: "fixture-secret",
  ADMETOS_WEBHOOK_SECRET_KEY: key.toString("base64"),
};

describe("Admetos consumer config", () => {
  it("is on only with the bus, a 32-byte key and an HTTPS endpoint", () => {
    expect(admetosConsumerConfigFromEnv("https://cadre.example.com", busEnv)?.endpoint).toBe(
      "https://cadre.example.com/api/admetos/events",
    );
    expect(
      admetosConsumerConfigFromEnv("https://cadre.example.com", {
        ...busEnv,
        ADMETOS_EVENTS_WEBHOOK_URL: "https://hooks.example.com/in",
      })?.endpoint,
    ).toBe("https://hooks.example.com/in");
    expect(
      admetosConsumerConfigFromEnv("https://cadre.example.com", {
        ...busEnv,
        ADMETOS_WEBHOOK_SECRET_KEY: "",
      }),
    ).toBeNull();
    expect(
      admetosConsumerConfigFromEnv("https://cadre.example.com", {
        ...busEnv,
        ADMETOS_WEBHOOK_SECRET_KEY: Buffer.alloc(16).toString("base64"),
      }),
    ).toBeNull();
    expect(admetosConsumerConfigFromEnv("http://127.0.0.1:3000", busEnv)).toBeNull();
  });
});

describe("sealed subscription secrets", () => {
  it("open only with the same key and the same row", () => {
    const sealed = sealAdmetosSecret(key, "whsec_fixture", admetosSecretAad("org_1", "sub_1"));
    expect(sealed.startsWith("v1:")).toBe(true);
    expect(sealed).not.toContain("whsec_fixture");
    expect(openAdmetosSecret(key, sealed, admetosSecretAad("org_1", "sub_1"))).toBe(
      "whsec_fixture",
    );
    expect(openAdmetosSecret(key, sealed, admetosSecretAad("org_2", "sub_1"))).toBeNull();
    expect(
      openAdmetosSecret(Buffer.alloc(32, 8), sealed, admetosSecretAad("org_1", "sub_1")),
    ).toBeNull();
    expect(openAdmetosSecret(key, "plain", admetosSecretAad("org_1", "sub_1"))).toBeNull();
  });
});

describe("delivery signatures", () => {
  const body = '{"x":1}';
  it("accept the bus's signature from any secret the org holds, within five minutes", () => {
    const header = signAdmetosDelivery("s2", body, 1000);
    expect(checkAdmetosSignature(["s1", "s2"], body, header, 1000)).toBe("ok");
    expect(checkAdmetosSignature(["s1", "s2"], body, header, 1300)).toBe("ok");
  });
  it("refuse anything else", () => {
    const header = signAdmetosDelivery("s1", body, 1000);
    expect(checkAdmetosSignature(["s1"], body, null, 1000)).toBe("missing");
    expect(checkAdmetosSignature(["s1"], body, "t=1000", 1000)).toBe("malformed");
    expect(checkAdmetosSignature(["s1"], body, header, 1301)).toBe("stale");
    expect(checkAdmetosSignature(["other"], body, header, 1000)).toBe("bad");
    expect(checkAdmetosSignature(["s1"], '{"x":2}', header, 1000)).toBe("bad");
    expect(checkAdmetosSignature([], body, header, 1000)).toBe("bad");
  });
});

const envelope = (over: Partial<AdmetosInboundEnvelope> & Record<string, unknown> = {}) =>
  JSON.stringify({
    specversion: "1.0",
    id: "evt_1",
    source: "https://govern.example.com",
    type: GOVERN_AGENT_STATUS_CHANGED,
    orgid: "org_1",
    data: { agentId: "agt_abcdefgh12", status: "suspended" },
    ...over,
  });

describe("Govern agent events", () => {
  const change = (over: Partial<AdmetosInboundEnvelope> & Record<string, unknown> = {}) =>
    governAgentChange(parseAdmetosEnvelope(envelope(over))!);
  it("stop or delete the bot", () => {
    expect(change()).toEqual({ agentId: "agt_abcdefgh12", kind: "stopped" });
    expect(change({ type: GOVERN_AGENT_DELETED, data: { agentId: "agt_abcdefgh12" } })).toEqual({
      agentId: "agt_abcdefgh12",
      kind: "deleted",
    });
  });
  it("never resume on reactivation, and ignore agents named another way", () => {
    expect(change({ data: { agentId: "agt_abcdefgh12", status: "active" } })).toBeNull();
    expect(change({ data: { agentId: "did:web:x", status: "suspended" } })).toBeNull();
    expect(change({ type: "com.admetos.other.thing.happened" })).toBeNull();
  });
  it("read only well-formed envelopes", () => {
    expect(parseAdmetosEnvelope("not json")).toBeNull();
    expect(parseAdmetosEnvelope(envelope({ specversion: "0.3" }))).toBeNull();
    expect(parseAdmetosEnvelope(envelope({ orgid: "" }))).toBeNull();
  });
});

function memoryStore(): AdmetosSubscriptionStore & {
  rows: { id: string; orgId: string; filter: string; endpoint: string; sealedSecret: string }[];
} {
  const rows: {
    id: string;
    orgId: string;
    filter: string;
    endpoint: string;
    sealedSecret: string;
  }[] = [];
  return {
    rows,
    secretsFor: async (orgId) => rows.filter((r) => r.orgId === orgId),
    held: async (orgId) => rows.filter((r) => r.orgId === orgId),
    store: async (row) => {
      rows.push(row);
    },
    forget: async (orgId, id) => {
      const i = rows.findIndex((r) => r.orgId === orgId && r.id === id);
      if (i >= 0) rows.splice(i, 1);
    },
    linkedOrgs: async () => ["org_1"],
  };
}

describe("one delivery", () => {
  const setup = () => {
    const store = memoryStore();
    store.rows.push({
      id: "sub_1",
      orgId: "org_1",
      filter: GOVERN_AGENT_STATUS_CHANGED,
      endpoint: config.endpoint,
      sealedSecret: sealAdmetosSecret(key, "whsec_1", admetosSecretAad("org_1", "sub_1")),
    });
    const apply = vi.fn().mockResolvedValue("applied");
    const applyMember = vi.fn().mockResolvedValue("applied");
    const applyOrgEnd = vi.fn().mockResolvedValue("applied");
    const applyErasure = vi.fn().mockResolvedValue("applied");
    const applyKeyRetired = vi.fn().mockResolvedValue("applied");
    return {
      store,
      apply,
      applyMember,
      applyOrgEnd,
      applyErasure,
      applyKeyRetired,
      deps: {
        config,
        store,
        applyAgent: apply,
        applyMember,
        applyOrgEnd,
        applyErasure,
        applyKeyRetired,
        personAccount: (subject: string) => ({
          providerId: "admetos",
          accountId: `hash-${subject}`,
        }),
        nowSeconds: () => 1000,
      },
    };
  };
  it("applies a signed Govern event once verified", async () => {
    const { deps, apply } = setup();
    const body = envelope();
    expect(
      await handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps),
    ).toEqual({ status: 200, result: "applied" });
    expect(apply).toHaveBeenCalledWith(
      {
        issuer: config.issuer,
        orgId: "org_1",
        eventId: "evt_1",
        type: GOVERN_AGENT_STATUS_CHANGED,
      },
      { agentId: "agt_abcdefgh12", kind: "stopped" },
    );
  });
  it("refuses a delivery signed for another org or with another secret", async () => {
    const { deps, apply } = setup();
    const other = envelope({ orgid: "org_2" });
    expect(
      (await handleAdmetosDelivery(other, signAdmetosDelivery("whsec_1", other, 1000), deps))
        .status,
    ).toBe(401);
    const body = envelope();
    expect(
      (await handleAdmetosDelivery(body, signAdmetosDelivery("guess", body, 1000), deps)).status,
    ).toBe(401);
    expect((await handleAdmetosDelivery("{}", null, deps)).status).toBe(401);
    expect(apply).not.toHaveBeenCalled();
  });
  it("ends a removed member's access, once per event", async () => {
    const { deps, applyMember, apply } = setup();
    const body = envelope({
      id: "evt_m1",
      type: ACCOUNTS_MEMBER_REMOVED,
      subject: "urn:admetos:accounts:person:usr_ada",
      data: {
        org: "org_1",
        memberId: "mem_1",
        userId: "usr_ada",
        role: "member",
        reason: "removed",
        by: "usr_owner",
      },
    });
    expect(
      await handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps),
    ).toEqual({ status: 200, result: "applied" });
    expect(applyMember).toHaveBeenCalledWith(
      { eventId: "evt_m1", type: ACCOUNTS_MEMBER_REMOVED },
      {
        kind: "removed",
        issuer: config.issuer,
        orgId: "org_1",
        providerId: "admetos",
        accountId: "hash-usr_ada",
      },
    );
    expect(apply).not.toHaveBeenCalled();
    expect(
      (await handleAdmetosDelivery(body, signAdmetosDelivery("forged", body, 1000), deps)).status,
    ).toBe(401);
  });
  it("mirrors a role change, and ignores a payload naming another org or person", async () => {
    const { deps, applyMember } = setup();
    const roleChanged = envelope({
      type: ACCOUNTS_MEMBER_ROLE_CHANGED,
      data: {
        org: "org_1",
        memberId: "mem_1",
        userId: "usr_ada",
        role: "admin",
        previousRole: "member",
        by: "usr_owner",
      },
    });
    await handleAdmetosDelivery(
      roleChanged,
      signAdmetosDelivery("whsec_1", roleChanged, 1000),
      deps,
    );
    expect(applyMember).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: "role_changed", role: "admin", orgId: "org_1" }),
    );
    applyMember.mockClear();
    for (const data of [
      { org: "org_2", userId: "usr_ada", role: "member" },
      { org: "org_1", userId: "usr_ada", role: "superuser" },
      { org: "org_1", userId: "../x", role: "member" },
    ]) {
      const body = envelope({ type: ACCOUNTS_MEMBER_ROLE_CHANGED, data });
      expect(
        await handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps),
      ).toEqual({ status: 200, result: "ignored" });
    }
    const wrongSubject = envelope({
      type: ACCOUNTS_MEMBER_REMOVED,
      subject: "urn:admetos:accounts:person:usr_other",
      data: { org: "org_1", userId: "usr_ada", role: "member" },
    });
    expect(
      await handleAdmetosDelivery(
        wrongSubject,
        signAdmetosDelivery("whsec_1", wrongSubject, 1000),
        deps,
      ),
    ).toEqual({ status: 200, result: "ignored" });
    expect(applyMember).not.toHaveBeenCalled();
  });
  it("carries the membership version as the contracts define it", async () => {
    const { deps, applyMember } = setup();
    const at = async (membershipVersion: unknown) => {
      const body = envelope({
        type: ACCOUNTS_MEMBER_ROLE_CHANGED,
        data: { org: "org_1", userId: "usr_ada", role: "admin", membershipVersion },
      });
      await handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps);
      return applyMember.mock.lastCall?.[1];
    };
    expect(await at(7)).toMatchObject({ kind: "role_changed", membershipVersion: 7 });
    for (const bad of [0, -1, 1.5, "7", null, Number.MAX_SAFE_INTEGER + 1])
      expect(await at(bad)).not.toHaveProperty("membershipVersion");
  });
  const signed = async (deps: Parameters<typeof handleAdmetosDelivery>[2], body: string) =>
    handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps);
  it("ends a deleted workspace's access, and Cadre's own removal from it", async () => {
    const { deps, applyOrgEnd, apply, applyMember } = setup();
    const deleted = envelope({
      id: "evt_d1",
      type: ACCOUNTS_ORGANIZATION_DELETED,
      subject: "urn:admetos:accounts:organization:org_1",
      data: { org: "org_1", by: "usr_owner" },
    });
    expect(await signed(deps, deleted)).toEqual({ status: 200, result: "applied" });
    expect(applyOrgEnd).toHaveBeenLastCalledWith(
      { eventId: "evt_d1", type: ACCOUNTS_ORGANIZATION_DELETED },
      { issuer: config.issuer, orgId: "org_1", kind: "organization_deleted" },
    );
    const uninstalled = envelope({
      id: "evt_u1",
      type: ACCOUNTS_INSTALLATION_REMOVED,
      data: { org: "org_1", appId: "cadre", installationId: "ins_1", by: "usr_owner" },
    });
    expect(await signed(deps, uninstalled)).toEqual({ status: 200, result: "applied" });
    expect(applyOrgEnd).toHaveBeenLastCalledWith(
      { eventId: "evt_u1", type: ACCOUNTS_INSTALLATION_REMOVED },
      { issuer: config.issuer, orgId: "org_1", kind: "installation_removed" },
    );
    expect(apply).not.toHaveBeenCalled();
    expect(applyMember).not.toHaveBeenCalled();
  });
  it("ignores another app's removal and a workspace event naming another org", async () => {
    const { deps, applyOrgEnd } = setup();
    for (const body of [
      envelope({
        type: ACCOUNTS_INSTALLATION_REMOVED,
        data: { org: "org_1", appId: "cadre-legacy", installationId: "ins_1", by: "usr_owner" },
      }),
      envelope({
        type: ACCOUNTS_INSTALLATION_REMOVED,
        data: { org: "org_1", appId: "podium", installationId: "ins_1", by: "usr_owner" },
      }),
      envelope({
        type: ACCOUNTS_INSTALLATION_REMOVED,
        data: { org: "org_2", appId: "cadre", installationId: "ins_1", by: "usr_owner" },
      }),
      envelope({ type: ACCOUNTS_ORGANIZATION_DELETED, data: { org: "org_2", by: "usr_owner" } }),
    ])
      expect(await signed(deps, body)).toEqual({ status: 200, result: "ignored" });
    expect(applyOrgEnd).not.toHaveBeenCalled();
  });
  it("pauses an agent Accounts revoked, and only that agent in this org", async () => {
    const { deps, apply } = setup();
    const revoked = envelope({
      id: "evt_r1",
      type: ACCOUNTS_AGENT_REVOKED,
      subject: "urn:admetos:accounts:agent:agt_abcdefgh12",
      data: { org: "org_1", agentId: "agt_abcdefgh12", by: "usr_operator" },
    });
    expect(await signed(deps, revoked)).toEqual({ status: 200, result: "applied" });
    expect(apply).toHaveBeenCalledWith(
      { issuer: config.issuer, orgId: "org_1", eventId: "evt_r1", type: ACCOUNTS_AGENT_REVOKED },
      { agentId: "agt_abcdefgh12", kind: "revoked" },
    );
    apply.mockClear();
    for (const data of [
      { org: "org_2", agentId: "agt_abcdefgh12", by: "usr_operator" },
      { org: "org_1", agentId: "did:web:x", by: "usr_operator" },
    ])
      expect(await signed(deps, envelope({ type: ACCOUNTS_AGENT_REVOKED, data }))).toEqual({
        status: 200,
        result: "ignored",
      });
    const otherSubject = envelope({
      type: ACCOUNTS_AGENT_REVOKED,
      subject: "urn:admetos:accounts:agent:agt_someoneelse1",
      data: { org: "org_1", agentId: "agt_abcdefgh12", by: "usr_operator" },
    });
    expect(await signed(deps, otherSubject)).toEqual({ status: 200, result: "ignored" });
    expect(apply).not.toHaveBeenCalled();
  });
  it("erases a person Accounts erased, as the account linked at sign-in", async () => {
    const { deps, applyErasure } = setup();
    const erased = envelope({
      id: "evt_e1",
      type: ACCOUNTS_PERSON_ERASED,
      subject: "urn:admetos:accounts:person:usr_ada",
      data: { org: "org_1", userId: "usr_ada", by: "usr_ada", membershipVersion: 3 },
    });
    expect(await signed(deps, erased)).toEqual({ status: 200, result: "applied" });
    expect(applyErasure).toHaveBeenCalledWith(
      { eventId: "evt_e1", type: ACCOUNTS_PERSON_ERASED },
      { issuer: config.issuer, orgId: "org_1", providerId: "admetos", accountId: "hash-usr_ada" },
    );
    applyErasure.mockClear();
    for (const over of [
      { data: { org: "org_2", userId: "usr_ada", by: "usr_ada" } },
      { data: { org: "org_1", userId: "../x", by: "usr_ada" } },
      {
        subject: "urn:admetos:accounts:person:usr_other",
        data: { org: "org_1", userId: "usr_ada", by: "usr_ada" },
      },
    ])
      expect(await signed(deps, envelope({ type: ACCOUNTS_PERSON_ERASED, ...over }))).toEqual({
        status: 200,
        result: "ignored",
      });
    expect(applyErasure).not.toHaveBeenCalled();
  });
  it("records a retired signing key for the issuer", async () => {
    const { deps, applyKeyRetired } = setup();
    const retired = envelope({
      id: "evt_k1",
      type: ACCOUNTS_SIGNING_KEY_RETIRED,
      subject: "urn:admetos:accounts:signing_key:key_1",
      data: { kid: "key_1" },
    });
    expect(await signed(deps, retired)).toEqual({ status: 200, result: "applied" });
    expect(applyKeyRetired).toHaveBeenCalledWith(
      { orgId: "org_1", eventId: "evt_k1", type: ACCOUNTS_SIGNING_KEY_RETIRED },
      { issuer: config.issuer, kid: "key_1" },
    );
    applyKeyRetired.mockClear();
    for (const data of [{}, { kid: "" }, { kid: "has space" }, { kid: 7 }])
      expect(await signed(deps, envelope({ type: ACCOUNTS_SIGNING_KEY_RETIRED, data }))).toEqual({
        status: 200,
        result: "ignored",
      });
    expect(applyKeyRetired).not.toHaveBeenCalled();
  });
  it("acknowledges a verified event it does not consume", async () => {
    const { deps, apply } = setup();
    const body = envelope({ type: "com.admetos.govern.policy.changed" });
    expect(
      await handleAdmetosDelivery(body, signAdmetosDelivery("whsec_1", body, 1000), deps),
    ).toEqual({ status: 200, result: "ignored" });
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("subscription reconciliation", () => {
  type Remote = { id: string; filter: string; endpoint: string };
  const bus = (remote: Remote[]) => {
    const calls: { method: string; url: string; body?: string }[] = [];
    let next = 1;
    const fetcher = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url: String(url), body: init?.body as string | undefined });
      if (String(url).endsWith("/oauth2/token"))
        return Response.json({ access_token: "machine", expires_in: 300 });
      if (method === "GET") return Response.json({ subscriptions: remote });
      if (method === "DELETE") return new Response(null, { status: 204 });
      const { filter, endpoint } = JSON.parse(String(init?.body));
      const made = { id: `sub_new${next++}`, filter, endpoint };
      remote.push(made);
      return Response.json({ ...made, secret: `whsec_${made.id}` }, { status: 201 });
    });
    return {
      calls,
      deps: {
        fetch: fetcher as unknown as typeof fetch,
        now: () => 1_000_000,
        cache: new AdmetosTokenCache(),
      },
    };
  };
  it("creates one subscription per consumed type and seals each secret", async () => {
    const store = memoryStore();
    const network = bus([]);
    const result = await ensureAdmetosSubscriptions("org_1", config, store, network.deps);
    expect(result).toEqual({
      ok: true,
      kept: [],
      created: ADMETOS_CONSUMED_EVENTS.map((_, i) => `sub_new${i + 1}`),
      removed: [],
    });
    expect(store.rows.map((r) => r.filter)).toEqual([...ADMETOS_CONSUMED_EVENTS]);
    expect(
      openAdmetosSecret(key, store.rows[0]!.sealedSecret, admetosSecretAad("org_1", "sub_new1")),
    ).toBe("whsec_sub_new1");
    const token = network.calls.find((c) => c.url.endsWith("/oauth2/token"));
    expect(new URLSearchParams(token?.body).get("scope")).toBe("events:subscribe");
    expect(new URLSearchParams(token?.body).get("org")).toBe("org_1");
    // A second pass changes nothing.
    expect(await ensureAdmetosSubscriptions("org_1", config, store, network.deps)).toEqual({
      ok: true,
      kept: ADMETOS_CONSUMED_EVENTS.map((_, i) => `sub_new${i + 1}`),
      created: [],
      removed: [],
    });
  });
  it("replaces a subscription whose secret Cadre no longer holds", async () => {
    const store = memoryStore();
    const network = bus([
      { id: "sub_lost", filter: GOVERN_AGENT_DELETED, endpoint: config.endpoint },
    ]);
    const result = await ensureAdmetosSubscriptions("org_1", config, store, network.deps);
    expect(result).toMatchObject({ ok: true, removed: ["sub_lost"] });
    expect(network.calls.some((c) => c.method === "DELETE" && c.url.endsWith("/sub_lost"))).toBe(
      true,
    );
    expect(store.rows).toHaveLength(ADMETOS_CONSUMED_EVENTS.length);
  });
  it("reports a refused installation without subscribing", async () => {
    const store = memoryStore();
    const deps = {
      fetch: (async () =>
        Response.json({ error: "invalid_grant" }, { status: 400 })) as unknown as typeof fetch,
      now: () => 1_000_000,
      cache: new AdmetosTokenCache(),
    };
    const result = await ensureAdmetosSubscriptions("org_1", config, store, deps);
    expect(result.ok).toBe(false);
    expect(store.rows).toEqual([]);
  });
});

describe("membership versions", () => {
  // Replays a sequence of stamped changes against one mark, the way
  // admitMembershipChange does, and returns the role left standing.
  const replay = (changes: Array<{ role: string; version?: number }>) => {
    let mark: number | undefined;
    let role: string | undefined;
    for (const change of changes) {
      if (!membershipChangeApplies(mark, change.version)) continue;
      if (change.version !== undefined) mark = change.version;
      role = change.role;
    }
    return { role, mark };
  };

  it("leaves the newer of two role changes delivered out of order", () => {
    expect(
      replay([
        { role: "owner", version: 8 },
        { role: "member", version: 7 },
      ]),
    ).toEqual({
      role: "owner",
      mark: 8,
    });
    expect(
      replay([
        { role: "member", version: 7 },
        { role: "owner", version: 8 },
      ]),
    ).toEqual({
      role: "owner",
      mark: 8,
    });
  });

  it("treats an unstamped change as older once a stamped one applied", () => {
    expect(replay([{ role: "owner", version: 3 }, { role: "member" }]).role).toBe("owner");
    expect(replay([{ role: "member" }, { role: "owner", version: 3 }]).role).toBe("owner");
  });

  it("orders by the rule", () => {
    expect(membershipChangeApplies(undefined, undefined)).toBe(true);
    expect(membershipChangeApplies(undefined, 1)).toBe(true);
    expect(membershipChangeApplies(5, 5)).toBe(true);
    expect(membershipChangeApplies(5, 6)).toBe(true);
    expect(membershipChangeApplies(5, 4)).toBe(false);
    expect(membershipChangeApplies(5, undefined)).toBe(false);
    expect(readMembershipVersion(1)).toBe(1);
    expect(readMembershipVersion(0)).toBeUndefined();
  });
});
