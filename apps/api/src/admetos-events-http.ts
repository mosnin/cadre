import {
  ADMETOS_EVENTS_WEBHOOK_PATH,
  ADMETOS_MAX_DELIVERY_BYTES,
  ADMETOS_SIGNATURE_HEADER,
  type AdmetosDeliveryDeps,
  handleAdmetosDelivery,
} from "@cadre/adapters";
import { getLogger } from "@cadre/logging";
import type { Hono } from "hono";
import { readBoundedBody } from "./http-body.js";

/**
 * The Admetos event bus delivers Govern agent and Accounts membership and lifecycle events here. Without the
 * consumer configured the route does not exist (404). Every refusal is 401.
 */
export function mountAdmetosEvents(app: Hono, deps: AdmetosDeliveryDeps | null) {
  if (!deps) return;
  app.post(ADMETOS_EVENTS_WEBHOOK_PATH, async (c) => {
    const body = await readBoundedBody(c.req.raw, ADMETOS_MAX_DELIVERY_BYTES);
    if (body === null) return c.json({ error: "Too large" }, 413);
    try {
      const outcome = await handleAdmetosDelivery(
        body,
        c.req.header(ADMETOS_SIGNATURE_HEADER),
        deps,
      );
      if (outcome.status === 401) return c.json({ error: "Unauthorized" }, 401);
      return c.json({ ok: true }, 200, { "Cache-Control": "no-store" });
    } catch (error) {
      getLogger().error("Admetos event delivery failed", error);
      // A 5xx asks the bus to retry; the dedupe row only commits with the change.
      return c.json({ error: "Unavailable" }, 503);
    }
  });
}
