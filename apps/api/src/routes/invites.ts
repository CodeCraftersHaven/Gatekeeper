import { env } from "@gatekeeper/config";
import { forgetInviteJoin, forgottenMemberId } from "@gatekeeper/database";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
    addGuildMember,
    exchangeCodeForToken,
    getBotGuildPreview,
    getBotUser,
    getCurrentUser,
    getInviteJoinAuthorizeUrl,
    guildIconUrl,
    revokeToken,
} from "../lib/discord.js";

export const INVITE_STATE_PREFIX = "inv.";
const STATE_COOKIE = "gatekeeper_invite_state";
const RECEIPT_TTL_MS = 30 * 60 * 1000;

const snowflake = { type: "string", pattern: "^\\d{17,20}$" };
const targetSchema = {
    querystring: {
        type: "object",
        anyOf: [{ required: ["code"] }, { required: ["gid"] }],
        properties: { code: { type: "string", maxLength: 32 }, gid: snowflake },
    },
};

type Target = { code?: string | undefined; gid?: string | undefined };

const dashboardUrl = (path: string) => `${env.BASE_URL.replace(/\/+$/, "")}${path}`;

const sign = (payload: string) => createHmac("sha256", env.JWT_SECRET).update(`invite-receipt:${payload}`).digest("base64url");

function createReceipt(guildId: string, userId: string) {
    const payload = `${guildId}.${userId}.${Date.now() + RECEIPT_TTL_MS}`;
    return `${payload}.${sign(payload)}`;
}

function readReceipt(receipt: string) {
    const [guildId, userId, expires, signature] = receipt.split(".");
    if (!guildId || !userId || !expires || !signature) return null;
    const expected = Buffer.from(sign(`${guildId}.${userId}.${expires}`));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    return Number(expires) > Date.now() ? { guildId, userId } : null;
}

async function findActiveInvite(fastify: FastifyInstance, { code, gid }: Target) {
    const link = code
        ? await fastify.prisma.inviteLink.findUnique({ where: { code } })
        : await fastify.prisma.inviteLink.findUnique({ where: { guildId_userId: { guildId: gid!, userId: "" } } });
    const settings = link && await fastify.prisma.inviteSettings.findUnique({ where: { guildId: link.guildId } });
    return link && settings?.enabled && settings.inviteCode ? { link, inviteCode: settings.inviteCode } : null;
}

export async function completeInviteJoin(fastify: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
    const { code, state = "" } = request.query as { code?: string; state?: string };
    const expected = request.cookies[STATE_COOKIE];
    reply.clearCookie(STATE_COOKIE, { path: "/" });
    const [, , linkCode = ""] = state.split(".");
    const retry = (error: string) => reply.redirect(dashboardUrl(`/inv?code=${encodeURIComponent(linkCode)}&error=${error}`));
    if (!expected || state !== expected) return retry("expired");
    if (!code) return retry("cancelled");
    const invite = linkCode ? await findActiveInvite(fastify, { code: linkCode }) : null;
    if (!invite) return retry("inactive");
    const { guildId } = invite.link;

    let accessToken: string | undefined;
    try {
        accessToken = (await exchangeCodeForToken(code)).access_token;
        const visitor = await getCurrentUser(accessToken);
        const added = await addGuildMember(guildId, visitor.id, accessToken);
        const known = await fastify.prisma.inviteJoin.findFirst({
            where: { guildId, memberId: { in: [visitor.id, forgottenMemberId(guildId, visitor.id)] } },
        });
        if (added && !known) {
            const inviterId = invite.link.userId && invite.link.userId !== visitor.id ? invite.link.userId : null;
            await fastify.prisma.inviteJoin.upsert({
                where: { guildId_memberId: { guildId, memberId: visitor.id } },
                update: {},
                create: { guildId, memberId: visitor.id, inviterId, code: invite.link.code },
            });
        }
        const stored = known ? known.memberId === visitor.id : added;
        return reply.redirect(dashboardUrl(`/inv/joined?gid=${guildId}${added ? "" : "&already=1"}#${stored ? createReceipt(guildId, visitor.id) : ""}`));
    } catch (error) {
        request.log.error(error, "Invite join failed");
        return retry("join");
    } finally {
        if (accessToken) await revokeToken(accessToken).catch(error => request.log.error(error, "Invite token revoke failed"));
    }
}

export default async function inviteRoutes(fastify: FastifyInstance) {
    fastify.get<{ Querystring: Target }>("/info", { schema: targetSchema }, async (request, reply) => {
        const invite = await findActiveInvite(fastify, request.query);
        if (!invite) return reply.code(404).send({ error: "This invite link is not active." });

        const { guildId, userId } = invite.link;
        const [guild, inviter] = await Promise.all([
            getBotGuildPreview(guildId),
            userId ? getBotUser(userId).catch(() => null) : null,
        ]);
        return {
            code: invite.link.code,
            gid: guildId,
            uuid: userId || null,
            server: { name: guild.name, iconUrl: guildIconUrl({ id: guildId, icon: guild.icon }), memberCount: guild.approximate_member_count },
            inviter: inviter && {
                username: inviter.global_name ?? inviter.username,
                avatarUrl: inviter.avatar ? `https://cdn.discordapp.com/avatars/${inviter.id}/${inviter.avatar}.png` : null,
            },
            fallbackUrl: `https://discord.gg/${invite.inviteCode}`,
        };
    });

    fastify.get<{ Querystring: Target }>("/authorize", { schema: targetSchema }, async (request, reply) => {
        const invite = await findActiveInvite(fastify, request.query);
        if (!invite) return reply.code(404).send({ error: "This invite link is not active." });

        const state = `${INVITE_STATE_PREFIX}${randomBytes(16).toString("base64url")}.${invite.link.code}`;
        reply.setCookie(STATE_COOKIE, state, {
            path: "/",
            secure: env.NODE_ENV === "production",
            httpOnly: true,
            sameSite: "lax",
            maxAge: 10 * 60,
        });
        return reply.redirect(getInviteJoinAuthorizeUrl(state));
    });

    fastify.post<{ Body: { receipt: string } }>("/forget", {
        schema: { body: { type: "object", required: ["receipt"], properties: { receipt: { type: "string", maxLength: 200 } } } },
    }, async (request, reply) => {
        const receipt = readReceipt(request.body.receipt);
        if (!receipt) return reply.code(400).send({ error: "This request has expired. Contact the Gatekeeper operator to delete your data." });
        await forgetInviteJoin(fastify.prisma, receipt.guildId, receipt.userId);
        return { deleted: true };
    });
}
