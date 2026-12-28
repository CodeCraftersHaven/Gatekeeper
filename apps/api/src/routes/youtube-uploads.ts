import { env } from "@gatekeeper/config";
import type { FastifyInstance, FastifyReply } from "fastify";
import { getBotGuildChannels, getBotGuildIds, getCurrentUserGuilds, hasAdministratorPermission } from "../lib/discord.js";

type Params = { guildId: string };
type SetupBody = {
    channelId: string;
    youtubeChannelId: string;
    messageTemplate: string;
};

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
const DEFAULT_MESSAGE_TEMPLATE = "🎬 **{video_title}**\n🔗 {video_link}";

function normalizeYoutubeChannelId(value: string) {
    const input = value.trim();
    if (CHANNEL_ID_PATTERN.test(input)) return input;

    try {
        const url = new URL(input);
        if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
        return url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})\/?$/)?.[1] ?? null;
    } catch {
        return null;
    }
}

function validMessageTemplate(value: unknown): value is string {
    if (typeof value !== "string" || !value.trim() || value.length > 2000) return false;
    const worstCase = value
        .replaceAll("{video_title}", "\u{1F600}".repeat(100))
        .replaceAll("{video_link}", "https://www.youtube.com/watch?v=XXXXXXXXXXX");
    return worstCase.length <= 2000;
}

async function requireAdministrator(fastify: FastifyInstance, guildId: string, accessToken: string) {
    const [guilds, botGuildIds] = await Promise.all([
        getCurrentUserGuilds(accessToken),
        getBotGuildIds(),
    ]);
    const guild = guilds.find((entry) => entry.id === guildId);
    if (!guild || !hasAdministratorPermission(guild)) throw new Error("FORBIDDEN");
    if (!botGuildIds.has(guildId)) throw new Error("BOT_NOT_IN_GUILD");
}

async function hasPremiumAccess(fastify: FastifyInstance, userId: string, guildId: string) {
    if (env.OWNER_IDS.split(",").some((id) => id.trim() === userId)) return true;

    return Boolean(await fastify.prisma.premiumEntitlement.findFirst({
        where: {
            active: true,
            AND: [
                { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
                { OR: [{ userId }, { guildId }] },
            ],
        },
        select: { id: true },
    }));
}

async function getLatestVideoId(channelId: string) {
    const url = new URL("https://www.youtube.com/feeds/videos.xml");
    url.searchParams.set("channel_id", channelId);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`YouTube upload feed returned HTTP ${response.status}`);
    const feed = await response.text();
    return feed.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] ?? null;
}

function sendError(reply: FastifyReply, error: unknown, fallback: string) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "FORBIDDEN" ? 403
        : message === "BOT_NOT_IN_GUILD" || message === "ALREADY_CONFIGURED_ELSEWHERE" ? 409
            : message === "PREMIUM_REQUIRED" ? 403
                : 502;
    const text = message === "FORBIDDEN" ? "Administrator permissions are required."
        : message === "BOT_NOT_IN_GUILD" ? "The bot is not in this server."
            : message === "ALREADY_CONFIGURED_ELSEWHERE" ? "Your YouTube alert is configured in another server. Remove it there before setting it up here."
                : message === "PREMIUM_REQUIRED" ? "YouTube upload alerts are a premium feature."
                    : fallback;
    return reply.code(status).send({ error: text });
}

export default async function youtubeUploadRoutes(fastify: FastifyInstance) {
    fastify.get<{ Params: Params }>("/:guildId/youtube-uploads", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            await requireAdministrator(fastify, request.params.guildId, request.user.accessToken);
            const subscription = await fastify.prisma.youtubeUploadSubscription.findUnique({
                where: { userId: request.user.id },
            });
            return { subscription };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to load YouTube upload setup.");
            return sendError(reply, error, "Failed to load YouTube upload setup.");
        }
    });

    fastify.put<{ Params: Params; Body: SetupBody }>("/:guildId/youtube-uploads", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);

            const youtubeChannelId = normalizeYoutubeChannelId(request.body?.youtubeChannelId ?? "");
            const channelId = request.body?.channelId?.trim();
            const messageTemplate = request.body?.messageTemplate;
            if (!youtubeChannelId) {
                return reply.code(400).send({ error: "Enter a YouTube channel ID or a youtube.com/channel/UC... URL." });
            }
            if (!channelId || !validMessageTemplate(messageTemplate)) {
                return reply.code(400).send({ error: "Choose a destination channel and enter a message template that fits Discord's 2,000-character limit." });
            }
            if (!(await hasPremiumAccess(fastify, request.user.id, guildId))) {
                throw new Error("PREMIUM_REQUIRED");
            }

            const channels = await getBotGuildChannels(guildId);
            if (!channels.some((channel) => channel.id === channelId && (channel.type === 0 || channel.type === 5))) {
                return reply.code(400).send({ error: "Choose a text or announcement channel in this server." });
            }

            const existing = await fastify.prisma.youtubeUploadSubscription.findUnique({
                where: { userId: request.user.id },
            });
            if (existing && existing.guildId !== guildId) throw new Error("ALREADY_CONFIGURED_ELSEWHERE");

            const youtubeChannelChanged = existing?.youtubeChannelId !== youtubeChannelId;
            const lastVideoId = youtubeChannelChanged ? await getLatestVideoId(youtubeChannelId) : existing.lastVideoId;
            const subscription = existing
                ? await fastify.prisma.youtubeUploadSubscription.update({
                    where: { id: existing.id },
                    data: { channelId, youtubeChannelId, messageTemplate, lastVideoId },
                })
                : await fastify.prisma.youtubeUploadSubscription.create({
                    data: {
                        userId: request.user.id,
                        guildId,
                        channelId,
                        youtubeChannelId,
                        messageTemplate,
                        lastVideoId,
                    },
                });
            return { subscription };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to save YouTube upload setup.");
            return sendError(reply, error, "Failed to save YouTube upload setup.");
        }
    });

    fastify.delete<{ Params: Params }>("/:guildId/youtube-uploads", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);
            const subscription = await fastify.prisma.youtubeUploadSubscription.findUnique({
                where: { userId: request.user.id },
            });
            if (!subscription || subscription.guildId !== guildId) {
                return reply.code(404).send({ error: "No YouTube alert setup was found for you in this server." });
            }
            await fastify.prisma.youtubeUploadSubscription.delete({ where: { id: subscription.id } });
            return { deleted: true };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to remove YouTube upload setup.");
            return sendError(reply, error, "Failed to remove YouTube upload setup.");
        }
    });
}
