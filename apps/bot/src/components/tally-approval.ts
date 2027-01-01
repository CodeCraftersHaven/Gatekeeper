import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import {
    answerTallyApproval,
    getApprovedTallyKey,
    isTallyUnauthorizedError,
    refreshTallyForm,
    TALLY_API_KEY_INSTRUCTIONS,
} from "@gatekeeper/tally-api";
import { tallyDelivery } from "#utils";

export default commandModule({
    type: CommandType.Button,
    async execute(ctx, { params, deps: { "@sern/client": client } }) {
        const [requestId, action] = params?.split("/") ?? [];
        const guild = ctx.guild;
        if (!requestId || (action !== "approve" && action !== "deny") || !guild) {
            return ctx.reply({ content: "This approval request is invalid.", flags: MessageFlags.Ephemeral });
        }
        const approval = await answerTallyApproval(
            {
                requestId,
                approve: action === "approve",
                userId: ctx.user.id,
                guildId: ctx.guildId,
                channelId: ctx.channelId,
                messageId: ctx.message.id,
            },
            async (requesterId) => {
                const member = await guild.members.fetch(requesterId).catch(() => null);
                return Boolean(
                    member && ctx.channel && "permissionsFor" in ctx.channel &&
                    ctx.channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel),
                );
            },
        );
        if ("error" in approval) {
            return ctx.reply({ content: approval.error, flags: MessageFlags.Ephemeral });
        }
        await ctx.deferUpdate();
        if (action === "deny") {
            return ctx.editReply({ content: "The Tally refresh request was denied.", components: [], allowedMentions: { parse: [] } });
        }
        await ctx.editReply({ content: "Tally refresh approved; checking submissions.", components: [], allowedMentions: { parse: [] } });
        try {
            const key = await getApprovedTallyKey(approval, ctx.channelId);
            if ("error" in key) return ctx.editReply({ content: key.error, components: [] });
            const result = await refreshTallyForm(tallyDelivery(client), approval.routeId, key.apiKey);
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
