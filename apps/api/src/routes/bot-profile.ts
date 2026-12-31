import type { FastifyInstance, FastifyReply } from "fastify";
import { env } from "@gatekeeper/config";
import { getBotGuildIds, getCurrentUserGuilds, hasAdministratorPermission, updateBotGuildProfile } from "../lib/discord.js";

type Params = { guildId: string };
type ProfileBody = {
    nickname?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    bio?: string | null;
};

const NICKNAME_MAX_LENGTH = 32;
const BIO_MAX_LENGTH = 190;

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

function isValidImageUrl(value: string) {
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}

function validateProfileBody(body: ProfileBody): string | null {
    if (body.nickname != null && (body.nickname.length < 1 || body.nickname.length > NICKNAME_MAX_LENGTH)) {
        return `The nickname must be between 1 and ${NICKNAME_MAX_LENGTH} characters.`;
    }
    if (body.bio != null && body.bio.length > BIO_MAX_LENGTH) {
        return `The about me text must be ${BIO_MAX_LENGTH} characters or fewer.`;
    }
    if (body.avatarUrl != null && !isValidImageUrl(body.avatarUrl)) {
        return "The avatar must be a direct http(s):// image URL.";
    }
    if (body.bannerUrl != null && !isValidImageUrl(body.bannerUrl)) {
        return "The banner must be a direct http(s):// image URL.";
    }
    return null;
}

function sendError(reply: FastifyReply, error: unknown, fallback: string) {
    const message = error instanceof Error ? error.message : "";
    if (message === "FORBIDDEN") return reply.code(403).send({ error: "Administrator permissions are required." });
    if (message === "BOT_NOT_IN_GUILD") return reply.code(409).send({ error: "The bot is not in this server." });
    if (message === "PREMIUM_REQUIRED") {
        return reply.code(403).send({ error: "Per-server bot profile customization is a premium feature." });
    }
    return reply.code(502).send({ error: message || fallback });
}

export default async function botProfileRoutes(fastify: FastifyInstance) {
    fastify.get<{ Params: Params }>("/:guildId/bot-profile", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);
            const [settings, premium] = await Promise.all([
                fastify.prisma.botProfileSettings.findUnique({ where: { gID: guildId } }),
                hasPremiumAccess(fastify, request.user.id, guildId),
            ]);
            return { settings, premium };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to load the bot's profile settings.");
            return sendError(reply, error, "Failed to load the bot's profile settings.");
        }
    });

    fastify.put<{ Params: Params; Body: ProfileBody }>("/:guildId/bot-profile", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);
            if (!(await hasPremiumAccess(fastify, request.user.id, guildId))) throw new Error("PREMIUM_REQUIRED");

            const body = request.body ?? {};
            const changes: ProfileBody = {
                ...("nickname" in body ? { nickname: body.nickname?.trim() || null } : {}),
                ...("avatarUrl" in body ? { avatarUrl: body.avatarUrl?.trim() || null } : {}),
                ...("bannerUrl" in body ? { bannerUrl: body.bannerUrl?.trim() || null } : {}),
                ...("bio" in body ? { bio: body.bio?.trim() || null } : {}),
            };
            if (Object.keys(changes).length === 0) {
                return reply.code(400).send({ error: "Provide at least one field to update: nickname, avatarUrl, bannerUrl, or bio." });
            }
            const validationError = validateProfileBody(changes);
            if (validationError) return reply.code(400).send({ error: validationError });

            await updateBotGuildProfile(guildId, {
                ...("nickname" in changes ? { nick: changes.nickname } : {}),
                ...("avatarUrl" in changes ? { avatarUrl: changes.avatarUrl } : {}),
                ...("bannerUrl" in changes ? { bannerUrl: changes.bannerUrl } : {}),
                ...("bio" in changes ? { bio: changes.bio } : {}),
            });

            const settings = await fastify.prisma.botProfileSettings.upsert({
                where: { gID: guildId },
                update: {
                    ...("nickname" in changes ? { nickname: changes.nickname ?? "" } : {}),
                    ...("avatarUrl" in changes ? { avatarUrl: changes.avatarUrl ?? "" } : {}),
                    ...("bannerUrl" in changes ? { bannerUrl: changes.bannerUrl ?? "" } : {}),
                    ...("bio" in changes ? { bio: changes.bio ?? "" } : {}),
                    updatedBy: request.user.id,
                },
                create: {
                    gID: guildId,
                    nickname: changes.nickname ?? "",
                    avatarUrl: changes.avatarUrl ?? "",
                    bannerUrl: changes.bannerUrl ?? "",
                    bio: changes.bio ?? "",
                    updatedBy: request.user.id,
                },
            });
            return { settings };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to save the bot's profile settings.");
            return sendError(reply, error, "Failed to save the bot's profile settings.");
        }
    });

    fastify.delete<{ Params: Params }>("/:guildId/bot-profile", { preHandler: fastify.authenticate }, async (request, reply) => {
        try {
            const { guildId } = request.params;
            await requireAdministrator(fastify, guildId, request.user.accessToken);
            if (!(await hasPremiumAccess(fastify, request.user.id, guildId))) throw new Error("PREMIUM_REQUIRED");

            await updateBotGuildProfile(guildId, { nick: null, avatarUrl: null, bannerUrl: null, bio: null });
            const settings = await fastify.prisma.botProfileSettings.upsert({
                where: { gID: guildId },
                update: { nickname: "", avatarUrl: "", bannerUrl: "", bio: "", updatedBy: request.user.id },
                create: { gID: guildId, nickname: "", avatarUrl: "", bannerUrl: "", bio: "", updatedBy: request.user.id },
            });
            return { settings };
        } catch (error) {
            fastify.log.error({ err: error, guildId: request.params.guildId }, "Failed to reset the bot's profile settings.");
            return sendError(reply, error, "Failed to reset the bot's profile settings.");
        }
    });
}
