import type { ExternalTokenVerifier } from "@cadre/adapter-kit";
import {
  ExternalAgentRefusal,
  externalAgentBot,
  externalAgentMessages,
  externalAgentRuns,
  type PrismaClient,
  resolveExternalPerson,
} from "@cadre/db";
import type { ExternalMcpAccess } from "./codex-mcp-http.js";

/** The MCP endpoint's view of outside people and agents, over Cadre's own records. */
export function externalMcpAccess(
  prisma: PrismaClient,
  verify: ExternalTokenVerifier,
): ExternalMcpAccess {
  return {
    verify,
    person: (principal, spaceId) => resolveExternalPerson(prisma, principal, spaceId),
    agent: async (principal) => {
      const bot = await externalAgentBot(prisma, principal);
      return { botId: bot.botId, spaceId: bot.spaceId, threadId: bot.threadId, name: bot.name };
    },
    agentMessages: (bot, limit) => externalAgentMessages(prisma, bot, limit),
    agentRuns: (bot, limit) => externalAgentRuns(prisma, bot, limit),
    isRefusal: (error): error is Error => error instanceof ExternalAgentRefusal,
  };
}
