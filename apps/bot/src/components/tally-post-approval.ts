import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { answerTallyPostRequest, describeTallyError } from "@gatekeeper/tally-api";
import { tallyPanelCaller } from "#utils";

export default commandModule({
    type: CommandType.Button,
    async execute(ctx, { params }) {
        const [requestId, action] = params?.split("/") ?? [];
        if (!requestId || (action !== "approve" && action !== "deny") || !ctx.inCachedGuild()) {
            return ctx.reply({ content: "This approval request is invalid.", flags: MessageFlags.Ephemeral });
        }
        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        const { guild } = ctx;
        const { actor, host } = tallyPanelCaller(ctx);
        try {
            const result = await answerTallyPostRequest(
                {
                    requestId,
                    approve: action === "approve",
                    userId: actor.userId,
                    isAdmin: actor.isAdmin,
                    guildId: guild.id,
                    channelId: ctx.channelId,
                    messageId: ctx.message.id,
                },
                host,
                async (requesterId, channelId) => {
                    const member = await guild.members.fetch(requesterId).catch(() => null);
                    const channel = await guild.channels.fetch(channelId).catch(() => null);
                    return Boolean(member && channel?.permissionsFor(member).has(PermissionFlagsBits.ViewChannel));
                },
            );
            if ("error" in result) return ctx.editReply(result.error);

            const outcome = result.url
                ? `response \`${result.submissionId}\` was posted: ${result.url}`
                : `the request to post response \`${result.submissionId}\` was denied.`;
            await ctx.message.edit({ content: `<@${result.requesterId}> ${outcome}`, components: [], allowedMentions: { parse: [] } });
            // Edits don't notify, so ping the requester with the link.
            if (result.url) {
                await ctx.message.reply({
                    content: `<@${result.requesterId}> ${outcome}`,
                    allowedMentions: { users: [result.requesterId], parse: [] },
                });
            }
            return ctx.editReply(result.url ? "Posted." : "Denied.");
        } catch (error) {
            return ctx.editReply(`Couldn't post the response: ${describeTallyError(error)}`);
        }
    },
});
