import type { ExternalTokenVerifier } from "@cadre/adapter-kit";
import type { AdmetosEventPublishing } from "@cadre/adapters";
import {
  cadreUrn,
  ExternalAgentRefusal,
  externalAgentBot,
  externalAgentMessages,
  externalAgentRuns,
  type PrismaClient,
  resolveExternalPerson,
} from "@cadre/db";
import type { ExternalMcpAccess } from "./codex-mcp-http.js";

/**
 * The MCP endpoint's view of outside people and agents, over Cadre's own
 * records. With `events`, the bot an agent's first call provisions is
 * reported on the Admetos bus as that agent's own act, with the token it
 * just presented as the proof (Admetos ADR 0019). The report runs alongside
 * the reply, never in its way, and the token lives only as long as it does.
 */
export function externalMcpAccess(
  prisma: PrismaClient,
  verify: ExternalTokenVerifier,
  events: Pick<AdmetosEventPublishing, "publishAsAgent"> | null = null,
): ExternalMcpAccess {
  return {
    verify,
    person: (principal, spaceId) => resolveExternalPerson(prisma, principal, spaceId),
    agent: async (principal, token) => {
      const bot = await externalAgentBot(prisma, principal);
      const subject = cadreUrn("bot", bot.botId);
      if (bot.provisioned && events && subject && principal.expiresAt !== undefined)
        void events.publishAsAgent(
          { type: "agent.created", subject },
          {
            agentId: principal.agentId,
            orgId: principal.orgId,
            token,
            expiresAt: principal.expiresAt,
          },
        );
      return { botId: bot.botId, spaceId: bot.spaceId, threadId: bot.threadId, name: bot.name };
    },
    agentMessages: (bot, limit) => externalAgentMessages(prisma, bot, limit),
    agentRuns: (bot, limit) => externalAgentRuns(prisma, bot, limit),
    isRefusal: (error): error is Error => error instanceof ExternalAgentRefusal,
  };
}
