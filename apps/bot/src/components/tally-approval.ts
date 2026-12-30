import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import {
    getSavedTallyApiKey,
    isTallyUnauthorizedError,
    refreshTallyForm,
    TALLY_API_KEY_INSTRUCTIONS,
} from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally-approval",
    async execute(ctx, { params, deps: { prisma } }) {
        const [requestId, action] = params?.split("/") ?? [];
        if (!requestId || (action !== "approve" && action !== "deny") || !ctx.guild) {
            return ctx.reply({ content: "This approval request is invalid.", flags: MessageFlags.Ephemeral });
        }
        const request = await prisma.tallyRefreshRequest.findUnique({
            where: { id: requestId },
            include: { route: true, credential: true },
        });
        if (!request || request.ownerId !== ctx.user.id || request.credential.ownerId !== ctx.user.id) {
            return ctx.reply({ content: "Only the key owner can respond to this approval request.", flags: MessageFlags.Ephemeral });
        }
        if (
            request.channelId !== ctx.channelId ||
            request.messageId !== ctx.message.id ||
            request.route.guildId !== ctx.guildId ||
            request.route.setupChannelId !== ctx.channelId ||
            request.route.credentialId !== request.credentialId
        ) {
            return ctx.reply({ content: "This approval request is no longer valid.", flags: MessageFlags.Ephemeral });
        }
        if (action === "approve") {
            const member = await ctx.guild.members.fetch(request.requesterId).catch(() => null);
            if (!member || !ctx.channel || !("permissionsFor" in ctx.channel) || !ctx.channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel)) {
                return ctx.reply({ content: "The requester no longer has access to this channel.", flags: MessageFlags.Ephemeral });
            }
        }
        const claimed = await prisma.tallyRefreshRequest.updateMany({
            where: {
                id: request.id,
                status: "pending",
                expiresAt: { gt: new Date() },
                route: { credentialId: request.credentialId, setupChannelId: ctx.channelId },
            },
            data: { status: action === "approve" ? "approved" : "denied" },
        });
        if (claimed.count !== 1) {
            return ctx.reply({ content: "This request has expired or was already handled.", flags: MessageFlags.Ephemeral });
        }
        await ctx.deferUpdate();
        if (action === "deny") {
            return ctx.editReply({ content: "The Tally refresh request was denied.", components: [], allowedMentions: { parse: [] } });
        }
        await ctx.editReply({ content: "Tally refresh approved; checking submissions.", components: [], allowedMentions: { parse: [] } });
        try {
            const route = await prisma.tallyFormRoute.findUnique({ where: { id: request.routeId }, select: { credentialId: true, setupChannelId: true } });
            if (!route || route.credentialId !== request.credentialId || route.setupChannelId !== ctx.channelId) {
                return ctx.editReply({ content: "The form configuration changed; no refresh was performed.", components: [] });
            }
            const apiKey = await getSavedTallyApiKey(prisma, request.credentialId);
            if (!apiKey) return ctx.editReply({ content: "The saved key is no longer available.", components: [] });
            const result = await refreshTallyForm(ctx.client, prisma, request.routeId, apiKey);
            if (!result || result.busy) return ctx.editReply({ content: "A Tally check is already running. Please retry.", components: [] });
            return ctx.editReply({
                content: `Tally refresh complete: ${result.fetched} new, ${result.delivered} delivered, ${result.failed} failed, ${result.remaining} queued.`,
                components: [],
            });
        } catch (error) {
            const reason = error instanceof Error ? error.message : "Unknown Tally error";
            const instructions = isTallyUnauthorizedError(error) ? `\n\n${TALLY_API_KEY_INSTRUCTIONS}` : "";
            return ctx.editReply({ content: `The refresh failed: ${reason}${instructions}`, components: [] });
        }
    },
});
