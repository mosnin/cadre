import {
  type AdmetosOutboxEvent,
  CADRE_OBJECT_KINDS,
  cadreLink,
  cadreUrn,
  LINK_RELATIONS,
  OBJECT_URN_PATTERN,
  type PrismaClient,
  UNIVERSAL_KINDS,
} from "@cadre/db";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { mountAdmetosObjects } from "./admetos-objects.js";

// Copied field for field from @admetos/contracts (packages/contracts/src/objects.ts).
// If the contract changes, this copy must change with it; that is the point of the test.
const C_UNIVERSAL_KINDS = [
  "person",
  "organization",
  "agent",
  "work",
  "document",
  "thread",
  "message",
  "meeting",
  "run",
  "file",
  "claim",
] as const;
const C_LINK_RELATIONS = [
  "from",
  "about",
  "part_of",
  "blocks",
  "mentions",
  "result_of",
  "same_as",
] as const;
const C_URN =
  /^urn:admetos:([a-z][a-z0-9-]*[a-z0-9]):([a-z][a-z0-9_]{0,39}):([A-Za-z0-9._~-]{1,128})$/;
const Ref = z.object({
  urn: z.string().max(256).regex(C_URN),
  is: z.enum(C_UNIVERSAL_KINDS).optional(),
  title: z.string().max(200).optional(),
});
const Link = Ref.extend({ rel: z.enum(C_LINK_RELATIONS) }).strict();
const ObjectCard = z.discriminatedUnion("is", [
  z
    .object({
      is: z.literal("agent"),
      title: z.string().max(200),
      status: z.enum(["active", "paused", "stopped"]).optional(),
    })
    .strict(),
  z
    .object({
      is: z.literal("run"),
      title: z.string().max(200),
      state: z.enum(["queued", "running", "succeeded", "failed", "canceled"]),
    })
    .strict(),
]);
const EventObjectData = z.object({ object: ObjectCard, links: z.array(Link).max(20).optional() });

describe("the copied contract", () => {
  it("matches Cadre's constants", () => {
    expect([...UNIVERSAL_KINDS]).toEqual([...C_UNIVERSAL_KINDS]);
    expect([...LINK_RELATIONS]).toEqual([...C_LINK_RELATIONS]);
    expect(OBJECT_URN_PATTERN.source).toBe(C_URN.source);
    for (const { is } of Object.values(CADRE_OBJECT_KINDS)) {
      expect(C_UNIVERSAL_KINDS).toContain(is);
    }
  });

  it("accepts the cards and links Cadre publishes", () => {
    const shapes: Pick<AdmetosOutboxEvent, "subject" | "object" | "links">[] = [
      {
        subject: cadreUrn("run", "cmrun1")!,
        object: { is: "run", title: "Run", state: "failed" },
        links: [
          cadreLink("part_of", "conversation", "cmthread1")!,
          cadreLink("about", "bot", "cmbot1")!,
          cadreLink("from", "routine", "cmroutine1")!,
        ],
      },
      {
        subject: cadreUrn("bot", "cmbot2")!,
        object: { is: "agent", title: "Agent", status: "active" },
        links: [cadreLink("from", "bot", "cmbot1")!],
      },
    ];
    for (const shape of shapes) {
      expect(shape.subject).toMatch(C_URN);
      const parsed = EventObjectData.safeParse(shape);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });
});

describe("opening a record", () => {
  function app(userId: string | null) {
    const prisma = {
      routine: {
        findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) =>
          where.id === "routine-1" && where.userId === "user-1"
            ? { spaceId: "space-2", botId: "bot-1" }
            : null,
        ),
      },
      spaceMember: { findFirst: vi.fn(async () => ({ id: "m1" })) },
    } as unknown as PrismaClient;
    const hono = new Hono();
    mountAdmetosObjects(hono, {
      prisma,
      webOrigin: "https://cadre.example.com",
      userId: async () => userId,
    });
    return hono;
  }

  it("sends a signed-in owner to the record, in its space", async () => {
    const response = await app("user-1").request("/api/admetos/o/routine/routine-1");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://cadre.example.com/app/bot-1?routine=routine-1&space=space-2",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("sends anyone else home and the signed-out to sign in", async () => {
    for (const path of ["/api/admetos/o/routine/routine-2", "/api/admetos/o/computer/x"]) {
      const response = await app("user-1").request(path);
      expect(response.headers.get("location")).toBe("https://cadre.example.com/app");
    }
    expect(
      (await app("user-2").request("/api/admetos/o/routine/routine-1")).headers.get("location"),
    ).toBe("https://cadre.example.com/app");
    expect(
      (await app(null).request("/api/admetos/o/routine/routine-1")).headers.get("location"),
    ).toBe("https://cadre.example.com/login");
  });
});
