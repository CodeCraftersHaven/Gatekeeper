import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    canUseTallyCredential,
    getSavedTallyApiKey,
    getTallyPanelRoute,
    isTallyUnauthorizedError,
    refreshTallyForm,
    requestTallyApproval,
    TALLY_API_KEY_INSTRUCTIONS,
} from "@gatekeeper/tally-api";
import { buildTallyApiKeyModal, buildTallyApprovalButtons, tallyDelivery } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally-refresh",
    async execute(ctx, { params, deps: { "@sern/client": client } }) {
        const routeId = params?.split("/")[0];
        if (!routeId) return ctx.reply({ content: "This Tally refresh control is invalid.", flags: MessageFlags.Ephemeral });
        const route = await getTallyPanelRoute(routeId, {
            guildId: ctx.guildId,
            channelId: ctx.channelId,
            messageId: ctx.message.id,
        });
        if (!route) {
            return ctx.reply({ content: "This Tally control panel is no longer active.", flags: MessageFlags.Ephemeral });
        }

        const credential = route.credential;
        if (!credential) {
            return ctx.showModal(buildTallyApiKeyModal(`tally-refresh-key/${route.id}`, "One-time Tally refresh key"));
        }

        if (!canUseTallyCredential(credential, ctx.user.id)) {
            await ctx.deferReply({ flags: MessageFlags.Ephemeral });
            const channel = ctx.channel;
            if (!channel || !("send" in channel)) {
                return ctx.editReply("I couldn't post an approval request in this channel.");
            }
            const outcome = await requestTallyApproval(
                {
                    routeId: route.id,
                    credentialId: credential.id,
                    ownerId: credential.ownerId,
                    requesterId: ctx.user.id,
                    channelId: ctx.channelId,
                },
                async (requestId) => (await channel.send({
                    content: `<@${credential.ownerId}> <@${ctx.user.id}> requested a Tally refresh. Approve using your saved key? This request expires in 10 minutes.`,
                    components: [buildTallyApprovalButtons(requestId)],
                    allowedMentions: { users: [credential.ownerId], parse: [] },
                })).id,
            );
            return ctx.editReply({
                sent: "The key owner was notified. No API request will be made unless they approve.",
                pending: "An approval request is already pending for you.",
                failed: "I couldn't send the approval request. No API request was made.",
            }[outcome]);
        }

        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const apiKey = await getSavedTallyApiKey(credential.id);
            if (!apiKey) return ctx.editReply("The saved key is no longer available.");
            const result = await refreshTallyForm(tallyDelivery(client), route.id, apiKey);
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
