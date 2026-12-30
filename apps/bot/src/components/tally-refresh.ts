import { commandModule, CommandType } from "@sern/handler";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from "discord.js";
import {
    buildTallyApiKeyModal,
    getSavedTallyApiKey,
    isTallyUnauthorizedError,
    migrateLegacyTallyKey,
    refreshTallyForm,
    TALLY_API_KEY_INSTRUCTIONS,
} from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally-refresh",
    async execute(ctx, { params, deps: { prisma } }) {
        const routeId = params?.split("/")[0];
        if (!routeId) return ctx.reply({ content: "This Tally refresh control is invalid.", flags: MessageFlags.Ephemeral });
        let route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId }, include: { credential: true } });
        if (!route || route.guildId !== ctx.guildId || route.setupChannelId !== ctx.channelId || route.setupMessageId !== ctx.message.id) {
            return ctx.reply({ content: "This Tally control panel is no longer active.", flags: MessageFlags.Ephemeral });
        }
        if (!route.credentialId && route.credentialUserId) {
            await migrateLegacyTallyKey(prisma, route.credentialUserId);
            route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId }, include: { credential: true } });
            if (!route || route.guildId !== ctx.guildId || route.setupChannelId !== ctx.channelId || route.setupMessageId !== ctx.message.id) {
                return ctx.reply({ content: "This Tally control panel is no longer active.", flags: MessageFlags.Ephemeral });
            }
        }

        const credential = route.credential;
        if (!credential) {
            return ctx.showModal(buildTallyApiKeyModal(`tally-refresh-key/${route.id}`, "One-time Tally refresh key"));
        }

        const authorized = credential.ownerId === ctx.user.id ||
            credential.access === "everyone" ||
            (credential.access === "members" && credential.allowedUsers.includes(ctx.user.id));
        if (!authorized) {
            await ctx.deferReply({ flags: MessageFlags.Ephemeral });
            if (!ctx.channel || !("send" in ctx.channel)) {
                return ctx.editReply("I couldn't post an approval request in this channel.");
            }
            const existing = await prisma.tallyRefreshRequest.findFirst({
                where: {
                    routeId: route.id,
                    credentialId: credential.id,
                    requesterId: ctx.user.id,
                    status: "pending",
                    expiresAt: { gt: new Date() },
                },
                select: { id: true },
            });
            if (existing) return ctx.editReply("An approval request is already pending for you.");
            const request = await prisma.tallyRefreshRequest.create({
                data: {
                    routeId: route.id,
                    credentialId: credential.id,
                    requesterId: ctx.user.id,
                    ownerId: credential.ownerId,
                    channelId: ctx.channelId,
                    expiresAt: new Date(Date.now() + 10 * 60_000),
                },
            });
            try {
                const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
                    new ButtonBuilder().setCustomId(`tally-approval/${request.id}/approve`).setLabel("Approve").setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId(`tally-approval/${request.id}/deny`).setLabel("Deny").setStyle(ButtonStyle.Secondary),
                );
                const message = await ctx.channel.send({
                    content: `<@${credential.ownerId}> <@${ctx.user.id}> requested a Tally refresh. Approve using your saved key? This request expires in 10 minutes.`,
                    components: [controls],
                    allowedMentions: { users: [credential.ownerId], parse: [] },
                });
                await prisma.tallyRefreshRequest.update({ where: { id: request.id }, data: { messageId: message.id } });
                return ctx.editReply("The key owner was notified. No API request will be made unless they approve.");
            } catch {
                await prisma.tallyRefreshRequest.deleteMany({ where: { id: request.id } });
                return ctx.editReply("I couldn't send the approval request. No API request was made.");
            }
        }

        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const apiKey = await getSavedTallyApiKey(prisma, credential.id);
            if (!apiKey) return ctx.editReply("The saved key is no longer available.");
            const result = await refreshTallyForm(ctx.client, prisma, route.id, apiKey);
            if (!result) return ctx.editReply("A submission check is already running or the bot is still starting. Try again shortly.");
            if (result.busy) return ctx.editReply("A Tally check is already running for this form. Try again shortly.");
            return ctx.editReply(`Tally refresh: ${result.fetched} new, ${result.delivered} delivered, ${result.failed} failed, ${result.remaining} queued.`);
        } catch (error) {
            const reason = error instanceof Error ? error.message : "Unknown Tally error";
            const instructions = isTallyUnauthorizedError(error) ? `\n\n${TALLY_API_KEY_INSTRUCTIONS}` : "";
            return ctx.editReply(`The refresh failed: ${reason}${instructions}`);
        }
    },
});
