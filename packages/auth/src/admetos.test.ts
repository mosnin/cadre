import { describe, expect, it, vi } from "vitest";
import { admetosIdentity, admetosOAuthFromEnv, admetosSubject } from "./admetos.js";

const config = {
  issuer: "https://accounts.example",
  clientId: "cadre",
  clientSecret: "test-secret",
};
const discovery = {
  issuer: config.issuer,
  userinfo_endpoint: `${config.issuer}/oauth2/userinfo`,
};
const profile = {
  sub: "usr_one",
  name: "Example",
  email: "member@example.com",
  email_verified: true,
  org: { id: "org_one", slug: "example", name: "Example Co", role: "admin" },
};

function fetcher(info: unknown, doc: unknown = discovery) {
  return vi.fn(async (url: string | URL | Request) =>
    Response.json(String(url).endsWith("openid-configuration") ? doc : info),
  );
}

describe("Admetos sign-in boundary", () => {
  it("is off unless selected, and pins an https issuer origin with a client", () => {
    expect(admetosOAuthFromEnv({})).toBeUndefined();
    expect(
      admetosOAuthFromEnv({
        AUTH_PROVIDER: "admetos",
        ADMETOS_CLIENT_ID: "id",
        ADMETOS_CLIENT_SECRET: "secret",
      })?.issuer,
    ).toBe("https://accounts.admetos.org");
    for (const issuer of [
      "http://accounts.example",
      "https://user:pw@accounts.example",
      "https://accounts.example/path",
      "https://accounts.example?x=1",
    ])
      expect(() =>
        admetosOAuthFromEnv({
          AUTH_PROVIDER: "admetos",
          ADMETOS_ISSUER: issuer,
          ADMETOS_CLIENT_ID: "id",
          ADMETOS_CLIENT_SECRET: "secret",
        }),
      ).toThrow();
    expect(() => admetosOAuthFromEnv({ AUTH_PROVIDER: "admetos" })).toThrow();
  });

  it("keys accounts by issuer and subject, never by email", () => {
    expect(admetosSubject(config, "usr_one")).toBe(admetosSubject(config, "usr_one"));
    expect(admetosSubject(config, "usr_one")).not.toBe(
      admetosSubject({ ...config, issuer: "https://other.example" }, "usr_one"),
    );
  });

  it("reads a verified identity from the issuer's own userinfo endpoint", async () => {
    const fetch = fetcher(profile);
    expect(await admetosIdentity(config, "access-test", fetch)).toEqual(profile);
    expect(fetch).toHaveBeenLastCalledWith(
      "https://accounts.example/oauth2/userinfo",
      expect.objectContaining({
        redirect: "error",
        cache: "no-store",
        headers: {
          authorization: "Bearer access-test",
          traceparent: expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/),
        },
      }),
    );
  });

  it("refuses unverified email, missing subject, and a foreign issuer or userinfo host", async () => {
    for (const change of [{ email_verified: false }, { sub: "" }, { email: "no-at-sign" }])
      await expect(
        admetosIdentity(config, "t", fetcher({ ...profile, ...change })),
      ).rejects.toThrow();
    await expect(
      admetosIdentity(
        config,
        "t",
        fetcher(profile, { ...discovery, issuer: "https://evil.example" }),
      ),
    ).rejects.toThrow();
    await expect(
      admetosIdentity(
        config,
        "t",
        fetcher(profile, { ...discovery, userinfo_endpoint: "https://evil.example/userinfo" }),
      ),
    ).rejects.toThrow();
  });

  it("drops a malformed org claim rather than trusting it", async () => {
    const identity = await admetosIdentity(config, "t", fetcher({ ...profile, org: { id: "x" } }));
    expect(identity.org).toBeUndefined();
  });
});
