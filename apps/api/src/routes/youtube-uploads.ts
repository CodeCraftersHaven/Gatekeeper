import { env } from "@gatekeeper/config";
import type { FastifyInstance, FastifyReply } from "fastify";
import { getBotGuildChannels, getBotGuildIds, getCurrentUserGuilds, hasAdministratorPermission } from "../lib/discord.js";

type Params = { guildId: string };
type SetupBody = {
    channelId: string;
    youtubeChannelId: string;
    messageTemplate: string;
};
type YoutubeApiError = {
    error?: {
        message?: string;
        errors?: Array<{ reason?: string }>;
    };
};
type YoutubeChannelsResponse = {
    items?: Array<{
        id?: string;
        contentDetails?: {
            relatedPlaylists?: { uploads?: string };
        };
    }>;
};
type YoutubePlaylistItemsResponse = {
    items?: Array<{
        contentDetails?: { videoId?: string };
        snippet?: { resourceId?: { videoId?: string } };
    }>;
};

const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

function getChannelLookup(value: unknown) {
    if (typeof value !== "string") return null;
    const input = value.trim();
    if (CHANNEL_ID_PATTERN.test(input)) return { parameter: "id", value: input };
    if (input.startsWith("@") && input.length > 1) {
        return { parameter: "forHandle", value: input.slice(1) };
    }

    try {
        const urlInput = /^[a-z][a-z\d+.-]*:\/\//i.test(input) ? input : `https://${input}`;
        const url = new URL(urlInput);
        if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
        const channelMatch = url.pathname.match(/^\/channel\/(UC[A-Za-z0-9_-]{22})(?:\/.*)?$/);
        if (channelMatch?.[1]) return { parameter: "id", value: channelMatch[1] };
        const handleMatch = url.pathname.match(/^\/@([^/]+)(?:\/.*)?$/);
        if (handleMatch?.[1]) {
            return { parameter: "forHandle", value: decodeURIComponent(handleMatch[1]).replace(/^@/, "") };
        }
        const usernameMatch = url.pathname.match(/^\/user\/([^/]+)(?:\/.*)?$/);
        if (usernameMatch?.[1]) {
            return { parameter: "forUsername", value: decodeURIComponent(usernameMatch[1]) };
        }
        return null;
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

async function youtubeDataRequest<T>(url: URL): Promise<T> {
    if (!env.YOUTUBE_API_KEY) throw new Error("YOUTUBE_API_NOT_CONFIGURED");
    url.searchParams.set("key", env.YOUTUBE_API_KEY);
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) {
        const body = await response.json() as YoutubeApiError;
        const reason = body.error?.errors?.map((error) => error.reason).filter(Boolean).join(", ");
        throw new Error(`YouTube Data API returned HTTP ${response.status}${reason ? ` (${reason})` : ""}: ${body.error?.message ?? "request failed"}`);
    }
    return response.json() as Promise<T>;
}

async function resolveYoutubeChannel(input: string) {
    const lookup = getChannelLookup(input);
    if (!lookup) throw new Error("INVALID_YOUTUBE_CHANNEL_INPUT");
    const url = new URL("https://youtube.googleapis.com/youtube/v3/channels");
    url.searchParams.set("part", "contentDetails");
    url.searchParams.set(lookup.parameter, lookup.value);
    const response = await youtubeDataRequest<YoutubeChannelsResponse>(url);
    const channel = response.items?.[0];
    const channelId = channel?.id;
    const uploadsPlaylistId = channel?.contentDetails?.relatedPlaylists?.uploads;
    if (!channelId || !uploadsPlaylistId) throw new Error("YOUTUBE_CHANNEL_NOT_FOUND");
    return { channelId, uploadsPlaylistId };
}

async function getLatestVideoId(uploadsPlaylistId: string) {
    const playlistUrl = new URL("https://youtube.googleapis.com/youtube/v3/playlistItems");
    playlistUrl.searchParams.set("part", "snippet,contentDetails");
    playlistUrl.searchParams.set("playlistId", uploadsPlaylistId);
    playlistUrl.searchParams.set("maxResults", "1");
    const playlistData = await youtubeDataRequest<YoutubePlaylistItemsResponse>(playlistUrl);
    return playlistData.items?.[0]?.contentDetails?.videoId
        ?? playlistData.items?.[0]?.snippet?.resourceId?.videoId
        ?? null;
}

function sendError(reply: FastifyReply, error: unknown, fallback: string) {
    const message = error instanceof Error ? error.message : "";
    if (message === "FORBIDDEN") return reply.code(403).send({ error: "Administrator permissions are required." });
    if (message === "BOT_NOT_IN_GUILD") return reply.code(409).send({ error: "The bot is not in this server." });
    if (message === "ALREADY_CONFIGURED_ELSEWHERE") {
        return reply.code(409).send({ error: "Your YouTube alert is configured in another server. Remove it there before setting it up here." });
    }
    if (message === "PREMIUM_REQUIRED") return reply.code(403).send({ error: "YouTube upload alerts are a premium feature." });
    if (message === "YOUTUBE_API_NOT_CONFIGURED") {
        return reply.code(503).send({ error: "YouTube upload alerts are unavailable until the server configures a YouTube Data API key." });
    }
    if (message === "INVALID_YOUTUBE_CHANNEL_INPUT") {
        return reply.code(400).send({ error: "Enter a UC... channel ID, a channel URL, or an @handle." });
    }
    if (message === "YOUTUBE_CHANNEL_NOT_FOUND") {
        return reply.code(400).send({ error: "No YouTube channel was found for that input." });
    }
    return reply.code(502).send({ error: fallback });
}

export default async function youtubeUploadRoutes(fastify: FastifyInstance) {
    fastify.get<{ Params: Params }>("/:guildId/youtube-uploads", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            await requireAdministrator(fastify, request.params.guildId, request.user.accessToken);
            const [subscription, premium] = await Promise.all([
                fastify.prisma.youtubeUploadSubscription.findUnique({ where: { userId: request.user.id } }),
                hasPremiumAccess(fastify, request.user.id, request.params.guildId),
            ]);
            return { subscription, premium };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to load YouTube upload setup.");
            return sendError(reply, error, "Failed to load YouTube upload setup.");
        }
    });

    fastify.put<{ Params: Params; Body: SetupBody }>("/:guildId/youtube-uploads", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);

            const channelInput = request.body?.youtubeChannelId ?? "";
            const channelId = request.body?.channelId?.trim();
            const messageTemplate = request.body?.messageTemplate;
            if (!getChannelLookup(channelInput)) {
                return reply.code(400).send({ error: "Enter a UC... channel ID, a channel URL, or an @handle." });
            }
            if (!channelId || !validMessageTemplate(messageTemplate)) {
                return reply.code(400).send({ error: "Choose a destination channel and enter a message template that fits Discord's 2,000-character limit." });
            }
            if (!(await hasPremiumAccess(fastify, request.user.id, guildId))) {
                throw new Error("PREMIUM_REQUIRED");
            }
            if (!env.YOUTUBE_API_KEY) throw new Error("YOUTUBE_API_NOT_CONFIGURED");

            const channels = await getBotGuildChannels(guildId);
            if (!channels.some((channel) => channel.id === channelId && (channel.type === 0 || channel.type === 5))) {
                return reply.code(400).send({ error: "Choose a text or announcement channel in this server." });
            }

            const existing = await fastify.prisma.youtubeUploadSubscription.findUnique({
                where: { userId: request.user.id },
            });
            if (existing && existing.guildId !== guildId) throw new Error("ALREADY_CONFIGURED_ELSEWHERE");

            const resolvedChannel = await resolveYoutubeChannel(channelInput);
            const youtubeChannelId = resolvedChannel.channelId;
            const youtubeChannelChanged = existing?.youtubeChannelId !== youtubeChannelId;
            const lastVideoId = youtubeChannelChanged
                ? await getLatestVideoId(resolvedChannel.uploadsPlaylistId)
                : existing.lastVideoId;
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
