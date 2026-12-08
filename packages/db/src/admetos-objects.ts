import type { PrismaClient } from "./client.js";

/**
 * Cadre's records in the Admetos shared model (@admetos/contracts
 * objects.ts). Cadre does not depend on the Admetos packages: the shapes it
 * needs are copied here and admetos-objects.test.ts pins them to the contract.
 *
 * Every record has one name everywhere, `urn:admetos:cadre:<kind>:<id>`, with
 * Cadre's own id:
 *   - bot          (is agent)  an AI teammate;
 *   - conversation (is thread) a bot's conversation, or a group chat's;
 *   - routine      (is work)   a scheduled or webhook-started job a bot does;
 *   - run          (is run)    one execution by a bot.
 * Computers are not declared: a machine is none of the universal kinds, and a
 * wrong kind would tell every other app something untrue about it.
 *
 * Cards follow Cadre's payload rule for the bus: ids and states only, never
 * names, message text or errors, so titles are the kind's own word.
 */

export const ADMETOS_OBJECTS_APP_ID = "cadre";

/** `UNIVERSAL_KINDS` in the contract. */
export const UNIVERSAL_KINDS = [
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
export type UniversalKind = (typeof UNIVERSAL_KINDS)[number];

/** `LINK_RELATIONS` in the contract. */
export const LINK_RELATIONS = [
  "from",
  "about",
  "part_of",
  "blocks",
  "mentions",
  "result_of",
  "same_as",
] as const;
export type LinkRelation = (typeof LINK_RELATIONS)[number];

/** `OBJECT_URN_PATTERN` in the contract. */
export const OBJECT_URN_PATTERN =
  /^urn:admetos:([a-z][a-z0-9-]*[a-z0-9]):([a-z][a-z0-9_]{0,39}):([A-Za-z0-9._~-]{1,128})$/;

export interface AdmetosRef {
  urn: string;
  is?: UniversalKind;
  title?: string;
}
export interface AdmetosLink extends AdmetosRef {
  rel: LinkRelation;
}

/** The card kinds Cadre publishes (a subset of the contract's ObjectCard). */
export type AdmetosObjectCard =
  | { is: "agent"; title: string; status?: "active" | "paused" | "stopped" }
  | { is: "run"; title: string; state: "queued" | "running" | "succeeded" | "failed" | "canceled" };

export const CADRE_OBJECT_KINDS = {
  bot: { is: "agent", description: "An AI teammate with its own conversation and computer." },
  conversation: { is: "thread", description: "A conversation with a bot or a group of bots." },
  routine: { is: "work", description: "A job a bot does on a schedule or a webhook." },
  run: { is: "run", description: "One execution by a bot." },
} as const satisfies Record<string, { is: UniversalKind; description: string }>;
export type CadreObjectKind = keyof typeof CADRE_OBJECT_KINDS;

export function isCadreObjectKind(kind: string): kind is CadreObjectKind {
  return Object.hasOwn(CADRE_OBJECT_KINDS, kind);
}

/** The record's name, or null when the id cannot be part of a URN. */
export function cadreUrn(kind: CadreObjectKind, id: string): string | null {
  const urn = `urn:admetos:${ADMETOS_OBJECTS_APP_ID}:${kind}:${id}`;
  return OBJECT_URN_PATTERN.test(urn) ? urn : null;
}

/** A link to a Cadre record, or null when its id cannot be named. */
export function cadreLink(
  rel: LinkRelation,
  kind: CadreObjectKind,
  id: string | null | undefined,
): AdmetosLink | null {
  const urn = id ? cadreUrn(kind, id) : null;
  return urn ? { rel, urn, is: CADRE_OBJECT_KINDS[kind].is } : null;
}

/**
 * `same_as` the agent Govern vouches for: a bot provisioned for an Admetos
 * agent is that agent's Cadre profile, so the two records name one thing.
 */
export function governAgentLink(agentId: string | null | undefined): AdmetosLink | null {
  const urn = agentId ? `urn:admetos:govern:agent:${agentId}` : null;
  return urn && OBJECT_URN_PATTERN.test(urn) ? { rel: "same_as", urn, is: "agent" } : null;
}

/** Where /api/admetos/o/<kind>/<id> is served; the manifest's URL templates use it. */
export const ADMETOS_OBJECT_PATH = "/api/admetos/o";

const SAFE_ID = /^[A-Za-z0-9._~-]{1,128}$/;

/**
 * Where a record opens in the web app for this person, with the space it lives
 * in, or null when it is missing, malformed or not theirs. Bots, and everything
 * that hangs off them, belong to one person in one space, so the check is the
 * same one the app makes: the person's own record in a space they belong to.
 * Missing and forbidden answer the same.
 */
export async function locateAdmetosObject(
  prisma: PrismaClient,
  userId: string,
  kind: string,
  id: string,
): Promise<{ spaceId: string; path: string } | null> {
  if (!isCadreObjectKind(kind) || !SAFE_ID.test(id)) return null;
  const located = await locate(prisma, userId, kind, id);
  if (!located) return null;
  const member = await prisma.spaceMember.findFirst({
    where: { userId, spaceId: located.spaceId },
    select: { id: true },
  });
  return member ? located : null;
}

async function locate(
  prisma: PrismaClient,
  userId: string,
  kind: CadreObjectKind,
  id: string,
): Promise<{ spaceId: string; path: string } | null> {
  const enc = encodeURIComponent;
  const conversationPath = (thread: { botId: string | null; groupId: string | null }) =>
    thread.botId
      ? `/app/${enc(thread.botId)}`
      : thread.groupId
        ? `/app/g/${enc(thread.groupId)}`
        : null;
  switch (kind) {
    case "bot": {
      const bot = await prisma.bot.findFirst({
        where: { id, userId },
        select: { spaceId: true },
      });
      return bot ? { spaceId: bot.spaceId, path: `/app/${enc(id)}` } : null;
    }
    case "conversation": {
      const thread = await prisma.thread.findFirst({
        where: { id, userId },
        select: { spaceId: true, botId: true, groupId: true },
      });
      const path = thread && conversationPath(thread);
      return thread && path ? { spaceId: thread.spaceId, path } : null;
    }
    case "routine": {
      const routine = await prisma.routine.findFirst({
        where: { id, userId },
        select: { spaceId: true, botId: true },
      });
      return routine
        ? {
            spaceId: routine.spaceId,
            path: `/app/${enc(routine.botId)}?routine=${enc(id)}`,
          }
        : null;
    }
    case "run": {
      const run = await prisma.run.findFirst({
        where: { id, userId },
        select: { spaceId: true, thread: { select: { botId: true, groupId: true } } },
      });
      const path = run && conversationPath(run.thread);
      return run && path ? { spaceId: run.spaceId, path } : null;
    }
  }
}
