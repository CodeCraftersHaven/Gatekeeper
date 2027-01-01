import type { FastifyInstance, FastifyReply } from "fastify";
import { Prisma } from "@prisma/client";
import {
  createBotGuildRole,
  deleteBotGuildRole,
  getBotGuildIds,
  getBotGuildMember,
  getBotGuildRoles,
  getCurrentUserGuilds,
  hasAdministratorPermission,
} from "../lib/discord.js";

type Params = { guildId: string };
type RankParams = Params & { rank: string };

async function requireAdministrator(guildId: string, accessToken: string) {
  const [guilds, botGuildIds] = await Promise.all([getCurrentUserGuilds(accessToken), getBotGuildIds()]);
  const guild = guilds.find((entry) => entry.id === guildId);
  if (!guild || !hasAdministratorPermission(guild)) throw new Error("FORBIDDEN");
  if (!botGuildIds.has(guildId)) throw new Error("BOT_NOT_IN_GUILD");
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof Error && error.message === "FORBIDDEN") return reply.code(403).send({ error: "Administrator permissions are required." });
  if (error instanceof Error && error.message === "BOT_NOT_IN_GUILD") return reply.code(409).send({ error: "The bot is not in this server." });
  if (error instanceof Error && error.message === "ROLE_NOT_MANAGEABLE") return reply.code(400).send({ error: "The new role is not below the bot's highest role. Adjust the bot's role hierarchy and try again." });
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return reply.code(409).send({ error: "That role is already configured for another rank." });
  return reply.code(502).send({ error: "Failed to configure leveling ranks." });
}

async function roleOptions(guildId: string) {
  const [roles, member] = await Promise.all([getBotGuildRoles(guildId), getBotGuildMember(guildId)]);
  const everyone = roles.find((role) => role.id === guildId);
  if (!everyone) throw new Error("The server's everyone role was not returned by Discord.");
  const memberRoles = roles.filter((role) => member.roles.includes(role.id));
  if (memberRoles.length !== new Set(member.roles).size) throw new Error("Discord did not return all of the bot's roles.");
  const permissions = [everyone, ...memberRoles].reduce((bits, role) => bits | BigInt(role.permissions), 0n);
  const canManage = Boolean(permissions & ((1n << 3n) | (1n << 28n)));
  const highest = [everyone, ...memberRoles].sort((a, b) =>
    b.position - a.position || (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0),
  )[0]!;
  return {
    canManage,
    roles: roles.filter((role) => role.id !== guildId && !role.managed).map((role) => ({
      id: role.id,
      name: role.name,
      manageable: canManage && (role.position < highest.position || (role.position === highest.position && BigInt(role.id) > BigInt(highest.id))),
    })),
  };
}

function validRank(value: string) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const rank = Number(value);
  return Number.isSafeInteger(rank) && rank <= 250 ? rank : null;
}

export default async function levelingRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: Params }>("/:guildId/leveling-ranks", { preHandler: fastify.authenticate }, async (request, reply) => {
    const { guildId } = request.params;
    try {
      await requireAdministrator(guildId, request.user.accessToken);
      const [settings, ranks, options] = await Promise.all([
        fastify.prisma.levelSettings.findUnique({ where: { gID: guildId }, select: { levelsPerRank: true } }),
        fastify.prisma.levelRank.findMany({ where: { gID: guildId }, select: { rank: true, roleId: true }, orderBy: { rank: "asc" } }),
        roleOptions(guildId),
      ]);
      return { levelsPerRank: settings?.levelsPerRank ?? 10, ranks, ...options };
    } catch (error) {
      fastify.log.error({ err: error, guildId }, "Failed to load leveling ranks.");
      return sendError(reply, error);
    }
  });

  fastify.put<{ Params: Params; Body: { levelsPerRank?: unknown } }>("/:guildId/leveling-ranks/interval", { preHandler: fastify.authenticate }, async (request, reply) => {
    const { guildId } = request.params;
    try {
      await requireAdministrator(guildId, request.user.accessToken);
      const levelsPerRank = request.body?.levelsPerRank;
      if (typeof levelsPerRank !== "number" || !Number.isInteger(levelsPerRank) || levelsPerRank < 1 || levelsPerRank > 1000) {
        return reply.code(400).send({ error: "Levels per rank must be a whole number between 1 and 1000." });
      }
      await fastify.prisma.levelSettings.upsert({ where: { gID: guildId }, create: { gID: guildId, levelsPerRank }, update: { levelsPerRank } });
      return { levelsPerRank };
    } catch (error) {
      fastify.log.error({ err: error, guildId }, "Failed to save the rank interval.");
      return sendError(reply, error);
    }
  });

  fastify.put<{ Params: RankParams; Body: { roleId?: unknown; name?: unknown } }>("/:guildId/leveling-ranks/:rank", { preHandler: fastify.authenticate }, async (request, reply) => {
    const { guildId } = request.params;
    try {
      await requireAdministrator(guildId, request.user.accessToken);
      const rank = validRank(request.params.rank);
      const { roleId, name } = request.body ?? {};
      if (!rank || (typeof roleId === "string") === (typeof name === "string")) {
        return reply.code(400).send({ error: "Choose a rank from 1 to 250 and provide either an existing role or a new role name." });
      }
      const roleName = typeof name === "string" ? name.trim() : null;
      if (roleName !== null && (!roleName || roleName.length > 100)) return reply.code(400).send({ error: "Role names must contain 1 to 100 characters." });
      const options = await roleOptions(guildId);
      if (!options.canManage) return reply.code(400).send({ error: "The bot needs Manage Roles permission." });
      if (typeof roleId === "string") {
        if (!options.roles.some((role) => role.id === roleId && role.manageable)) return reply.code(400).send({ error: "Choose a non-managed role below the bot's highest role." });
        const duplicate = await fastify.prisma.levelRank.findUnique({ where: { gID_roleId: { gID: guildId, roleId } } });
        if (duplicate && duplicate.rank !== rank) return reply.code(409).send({ error: `That role is already configured for Rank ${duplicate.rank}.` });
      }
      await fastify.prisma.levelSettings.upsert({ where: { gID: guildId }, create: { gID: guildId }, update: {} });
      const created = roleName !== null ? await createBotGuildRole(guildId, roleName) : null;
      const selectedRoleId = created?.id ?? roleId;
      if (typeof selectedRoleId !== "string" || !selectedRoleId) throw new Error("No rank role was selected.");
      try {
        if (created) {
          const updatedRoles = await roleOptions(guildId);
          if (!updatedRoles.roles.some((role) => role.id === created.id && role.manageable)) throw new Error("ROLE_NOT_MANAGEABLE");
        }
        await fastify.prisma.levelRank.upsert({
          where: { gID_rank: { gID: guildId, rank } },
          create: { gID: guildId, rank, roleId: selectedRoleId },
          update: { roleId: selectedRoleId },
        });
      } catch (error) {
        if (created) {
          await deleteBotGuildRole(guildId, created.id).catch((cleanupError) => {
            fastify.log.error({ err: cleanupError, guildId, roleId: created.id }, "Failed to remove a role after rank setup failed.");
          });
        }
        throw error;
      }
      return { rank, roleId: selectedRoleId };
    } catch (error) {
      fastify.log.error({ err: error, guildId }, "Failed to save a rank role.");
      return sendError(reply, error);
    }
  });

  fastify.delete<{ Params: RankParams }>("/:guildId/leveling-ranks/:rank", { preHandler: fastify.authenticate }, async (request, reply) => {
    const { guildId } = request.params;
    try {
      await requireAdministrator(guildId, request.user.accessToken);
      const rank = validRank(request.params.rank);
      if (!rank) return reply.code(400).send({ error: "Choose a rank from 1 to 250." });
      const result = await fastify.prisma.levelRank.deleteMany({ where: { gID: guildId, rank } });
      return { deleted: result.count > 0 };
    } catch (error) {
      fastify.log.error({ err: error, guildId }, "Failed to remove a rank role.");
      return sendError(reply, error);
    }
  });
}
