import { describe, expect, it, vi } from "vitest";
import {
  cadreLink,
  cadreUrn,
  governAgentLink,
  isCadreObjectKind,
  locateAdmetosObject,
} from "./admetos-objects.js";
import type { PrismaClient } from "./client.js";

const USER = "user-1";

function fakePrisma(member = true) {
  const owned = <T>(rows: Record<string, T & { userId: string }>) =>
    vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
      const row = rows[where.id];
      return row && row.userId === where.userId ? row : null;
    });
  return {
    bot: { findFirst: owned({ "bot-1": { userId: USER, spaceId: "space-2" } }) },
    thread: {
      findFirst: owned({
        "thread-1": { userId: USER, spaceId: "space-2", botId: "bot-1", groupId: null },
        "thread-g": { userId: USER, spaceId: "space-2", botId: null, groupId: "group-1" },
      }),
    },
    routine: {
      findFirst: owned({ "routine-1": { userId: USER, spaceId: "space-2", botId: "bot-1" } }),
    },
    run: {
      findFirst: owned({
        "run-1": {
          userId: USER,
          spaceId: "space-2",
          thread: { botId: null, groupId: "group-1" },
        },
      }),
    },
    spaceMember: { findFirst: vi.fn(async () => (member ? { id: "m1" } : null)) },
  } as unknown as PrismaClient;
}

describe("Cadre records in the Admetos shared model", () => {
  it("names records with URNs the contract accepts", () => {
    expect(cadreUrn("bot", "cmabc123")).toBe("urn:admetos:cadre:bot:cmabc123");
    expect(cadreUrn("run", "a b")).toBeNull();
    expect(cadreLink("from", "routine", null)).toBeNull();
    expect(cadreLink("part_of", "conversation", "t1")).toEqual({
      rel: "part_of",
      urn: "urn:admetos:cadre:conversation:t1",
      is: "thread",
    });
    expect(governAgentLink("agt_abc12345")).toEqual({
      rel: "same_as",
      urn: "urn:admetos:govern:agent:agt_abc12345",
      is: "agent",
    });
    expect(governAgentLink(undefined)).toBeNull();
    expect(governAgentLink("not an id")).toBeNull();
    expect(isCadreObjectKind("computer")).toBe(false);
    expect(isCadreObjectKind("toString")).toBe(false);
  });

  it("opens each kind where the app shows it, in its space", async () => {
    const prisma = fakePrisma();
    const at = (kind: string, id: string) => locateAdmetosObject(prisma, USER, kind, id);
    expect(await at("bot", "bot-1")).toEqual({ spaceId: "space-2", path: "/app/bot-1" });
    expect(await at("conversation", "thread-1")).toEqual({
      spaceId: "space-2",
      path: "/app/bot-1",
    });
    expect(await at("conversation", "thread-g")).toEqual({
      spaceId: "space-2",
      path: "/app/g/group-1",
    });
    expect(await at("routine", "routine-1")).toEqual({
      spaceId: "space-2",
      path: "/app/bot-1?routine=routine-1",
    });
    expect(await at("run", "run-1")).toEqual({ spaceId: "space-2", path: "/app/g/group-1" });
  });

  it("answers the same for missing, someone else's, unknown and outside a space", async () => {
    const prisma = fakePrisma();
    expect(await locateAdmetosObject(prisma, USER, "bot", "bot-2")).toBeNull();
    expect(await locateAdmetosObject(prisma, "user-2", "bot", "bot-1")).toBeNull();
    expect(await locateAdmetosObject(prisma, USER, "computer", "bot-1")).toBeNull();
    expect(await locateAdmetosObject(prisma, USER, "bot", "../admin")).toBeNull();
    expect(await locateAdmetosObject(fakePrisma(false), USER, "bot", "bot-1")).toBeNull();
  });
});
