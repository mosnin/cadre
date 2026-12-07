import { ADMETOS_OBJECT_PATH, locateAdmetosObject, type PrismaClient } from "@cadre/db";
import type { Hono } from "hono";

/**
 * Opens a record another Admetos app names by URN: the manifest declares
 * `<auth origin>/api/admetos/o/<kind>/{id}` for each kind, and this sends a
 * signed-in person to where the web app shows it, in the space it lives in.
 * Signed out goes to sign-in; missing, malformed and someone else's all go to
 * the app's home, so the answer says nothing about a record the reader cannot see.
 */
export function mountAdmetosObjects(
  app: Hono,
  deps: {
    prisma: PrismaClient;
    webOrigin: string;
    userId: (request: Request) => Promise<string | null>;
  },
) {
  const web = new URL(deps.webOrigin).origin;
  app.get(`${ADMETOS_OBJECT_PATH}/:kind/:id`, async (c) => {
    c.header("Cache-Control", "no-store");
    const userId = await deps.userId(c.req.raw);
    if (!userId) return c.redirect(`${web}/login`, 302);
    const located = await locateAdmetosObject(
      deps.prisma,
      userId,
      c.req.param("kind"),
      c.req.param("id"),
    );
    if (!located) return c.redirect(`${web}/app`, 302);
    const target = new URL(located.path, web);
    target.searchParams.set("space", located.spaceId);
    return c.redirect(target.href, 302);
  });
}
