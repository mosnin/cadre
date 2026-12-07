import { createHash } from "node:crypto";
import { formatTraceparent, getLogContext, parseTraceparent } from "@cadre/logging";
import type { AdmetosLink, AdmetosObjectCard } from "./admetos-objects.js";
import type { Prisma } from "./client.js";

/**
 * The domain events Cadre may publish to the Admetos event bus. Anything not
 * listed never reaches the outbox. The adapter turns each into
 * `com.admetos.cadre.<type>`; the app manifest declares exactly these.
 */
export const ADMETOS_PUBLISHED_EVENTS = ["run.completed", "run.failed", "agent.created"] as const;
export type AdmetosPublishedEvent = (typeof ADMETOS_PUBLISHED_EVENTS)[number];

export interface AdmetosOutboxEvent {
  type: AdmetosPublishedEvent;
  /** The row that records the change. With `occurredAt` it fixes the event id. */
  sourceId: string;
  occurredAt: Date;
  spaceId: string;
  /** The record's URN (admetos-objects.ts cadreUrn). */
  subject: string;
  /** Who in Cadre caused it. Published as `data.actor`. */
  actor: { type: "user" | "agent"; id: string };
  /** Ids and other non-sensitive fields only: no message text, names, emails or secrets. */
  data: Record<string, string>;
  /** The record's card: published as `data.object`. */
  object: AdmetosObjectCard;
  /** Related records: published as `data.links`, at most 20. */
  links?: AdmetosLink[];
}

let publishing: { issuer: string } | null = null;

/**
 * Composition roots turn publishing on with the issuer whose org links count.
 * Until then nothing is written. Linked organizations are matched on issuer, so
 * pointing Cadre at another issuer never publishes under the old one's orgs.
 */
export function setAdmetosEventPublishing(config: { issuer: string } | null): void {
  publishing = config;
}

/** Whether a caller should spend a read on an event's links at all. */
export function admetosEventPublishingEnabled(): boolean {
  return publishing !== null;
}

const MAX_LINKS = 20;

const ULID = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A ULID-layout id that is deterministic in the change: 10 time characters
 * from when it happened, then 16 drawn from a SHA-256 of the source row. The
 * outbox is keyed on it and the bus is idempotent on it, so a retry or a second
 * report of the same change publishes once.
 */
export function admetosEventId(occurredAt: Date, sourceKey: string): string {
  let time = "";
  let t = Math.max(0, Math.floor(occurredAt.getTime()));
  for (let i = 0; i < 10; i++) {
    time = ULID[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const digest = createHash("sha256").update(`cadre-event:${sourceKey}`).digest();
  let random = "";
  for (let i = 0; i < 16; i++) random += ULID[digest[i]! % 32];
  return time + random;
}

/**
 * The W3C trace and span this write runs in (a request's or a job's), or null
 * when there is none. Stored on the row so its publish can continue the trace.
 */
export function activeAdmetosTrace(): { traceId: string; spanId: string } | null {
  const ctx = getLogContext();
  const traceId = ctx["trace.id"];
  const spanId = ctx["span.id"];
  if (typeof traceId !== "string" || typeof spanId !== "string") return null;
  const parsed = parseTraceparent(formatTraceparent(traceId, spanId));
  return parsed ? { traceId: parsed.traceId, spanId: parsed.spanId } : null;
}

/**
 * Record a change for the bus inside the caller's transaction, so it is
 * published if and only if the change commits. Does nothing while publishing
 * is off or when the space's organization is not linked to an Admetos org.
 */
export async function enqueueAdmetosEvent(
  tx: Prisma.TransactionClient,
  event: AdmetosOutboxEvent,
): Promise<boolean> {
  if (!publishing) return false;
  const space = await tx.space.findUnique({
    where: { id: event.spaceId },
    select: { organization: { select: { admetosIssuer: true, admetosOrgId: true } } },
  });
  const org = space?.organization;
  if (!org?.admetosOrgId || org.admetosIssuer !== publishing.issuer) return false;
  const created = await tx.admetosEventOutbox.createMany({
    data: {
      id: admetosEventId(event.occurredAt, `${event.type}:${event.sourceId}`),
      orgId: org.admetosOrgId,
      spaceId: event.spaceId,
      type: event.type,
      subject: event.subject,
      data: {
        ...event.data,
        actor: event.actor,
        object: event.object,
        ...(event.links?.length ? { links: event.links.slice(0, MAX_LINKS) } : {}),
      } as unknown as Prisma.InputJsonValue,
      occurredAt: event.occurredAt,
      ...activeAdmetosTrace(),
    },
    skipDuplicates: true,
  });
  return created.count === 1;
}
