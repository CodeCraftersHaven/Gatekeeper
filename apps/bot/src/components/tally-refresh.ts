import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { refreshTallyForm } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally-refresh",
    async execute(ctx, { params, deps: { prisma } }) {
        const routeId = params?.split("/")[0];
        if (!routeId) {
            return ctx.reply({
                content: "This Tally refresh control is invalid.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId } });
        if (!route || route.guildId !== ctx.guildId) {
            return ctx.reply({
                content: "This Tally form is no longer tracked in this server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (
            route.setupChannelId !== ctx.channelId ||
            route.setupMessageId !== ctx.message.id
        ) {
            return ctx.reply({
                content: route.setupChannelId
                    ? `This control panel is out of date. Use the current panel in <#${route.setupChannelId}>.`
                    : "This Tally control panel is no longer active.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const result = await refreshTallyForm(ctx.client, prisma, route.id);
            if (!result) {
                return ctx.editReply("A submission check is already running or the bot is still starting. Try again shortly.");
            }

            if (
                result.initialized &&
                result.fetched === 0 &&
                result.delivered === 0 &&
                result.remaining === 0
            ) {
                return ctx.editReply(
                    "Initial Tally sync complete. Existing submissions were skipped; new completed submissions will be checked.",
                );
            }

            if (result.busy && result.fetched === 0 && result.remaining === 0) {
                return ctx.editReply("A Tally check is already running for this form. Try again shortly.");
            }

            if (result.fetched === 0 && result.delivered === 0 && result.failed === 0 && result.remaining === 0) {
                return ctx.editReply("No new completed submissions were found for this form.");
            }

            return ctx.editReply(
                `Tally refresh for \`${route.tallyFormId}\`: ${result.fetched} new response(s) fetched, ${result.delivered} delivered, ${result.failed} failed attempt(s), ${result.remaining} still queued.`,
            );
        } catch (error) {
            console.error(`[Tally] Manual refresh failed for form route ${route.id}:`, error);
            return ctx.editReply("The refresh failed. Please try again later; the bot logged the error.");
        }
    },
});
