import { env } from "@gatekeeper/config";
import type { FastifyInstance, FastifyReply } from "fastify";
import { getBotGuildChannels, getBotGuildIds, getCurrentUserGuilds, hasAdministratorPermission, grantBotChannelPermissions } from "../lib/discord.js";

type Params = { guildId: string };
type SetupBody = {
    triggerChannelId?: string;
    categoryId?: string | null;
    defaultUserLimit?: number;
};

async function requireAdministrator(fastify: FastifyInstance, guildId: string, accessToken: string) {
    const [guilds, botGuildIds] = await Promise.all([
        getCurrentUserGuilds(accessToken),
        getBotGuildIds(),
    ]);
    const guild = guilds.find((entry) => entry.id === guildId);
    if (!guild || !hasAdministratorPermission(guild)) throw new Error("FORBIDDEN");
    if (!botGuildIds.has(guildId)) throw new Error("BOT_NOT_IN_GUILD");
}

function sendError(reply: FastifyReply, error: unknown) {
    const message = error instanceof Error ? error.message : "";
    if (message === "FORBIDDEN") return reply.code(403).send({ error: "Administrator permissions are required." });
    if (message === "BOT_NOT_IN_GUILD") return reply.code(409).send({ error: "The bot is not in this server." });
    return reply.code(502).send({ error: "Failed to configure temporary voice channels." });
}

export default async function temporaryVoiceRoutes(fastify: FastifyInstance) {
    fastify.get<{ Params: Params }>("/:guildId/temporary-voice", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            await requireAdministrator(fastify, request.params.guildId, request.user.accessToken);
            const settings = await fastify.prisma.temporaryVoiceSettings.findUnique({ where: { guildId: request.params.guildId } });
            return { settings };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to load temporary voice setup.");
            return sendError(reply, error);
        }
    });

    fastify.put<{ Params: Params; Body: SetupBody }>("/:guildId/temporary-voice", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);

            const triggerChannelId = request.body?.triggerChannelId?.trim();
            const categoryId = request.body?.categoryId?.trim() || null;
            const defaultUserLimit = request.body?.defaultUserLimit ?? 0;
            if (!triggerChannelId || !Number.isInteger(defaultUserLimit) || defaultUserLimit < 0 || defaultUserLimit > 99) {
                return reply.code(400).send({ error: "Choose a trigger voice channel and set a default limit between 0 and 99 (0 means unlimited)." });
            }

            const channels = await getBotGuildChannels(guildId);
            if (!channels.some((channel) => channel.id === triggerChannelId && channel.type === 2)) {
                return reply.code(400).send({ error: "The trigger must be a voice channel in this server." });
            }
            if (categoryId && !channels.some((channel) => channel.id === categoryId && channel.type === 4)) {
                return reply.code(400).send({ error: "Choose a category in this server, or leave the category unset." });
            }

            const everyonePermissions = (1n << 10n) | (1n << 20n);
            const botPermissions = everyonePermissions | (1n << 4n) | (1n << 11n) | (1n << 16n) | (1n << 24n);
            await Promise.all([
                grantBotChannelPermissions(triggerChannelId, guildId, 0, everyonePermissions.toString()),
                grantBotChannelPermissions(triggerChannelId, env.DISCORD_CLIENT_ID, 1, botPermissions.toString()),
            ]);

            const settings = await fastify.prisma.temporaryVoiceSettings.upsert({
                where: { guildId },
                update: { triggerChannelId, categoryId, defaultUserLimit, enabled: true },
                create: { guildId, triggerChannelId, categoryId, defaultUserLimit },
            });
            return { settings };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to save temporary voice setup.");
            return sendError(reply, error);
        }
    });
}
