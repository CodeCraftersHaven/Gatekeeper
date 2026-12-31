import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    isTallyUnauthorizedError,
    refreshTallyForm,
    TALLY_API_KEY_INSTRUCTIONS,
} from "#utils";

export default commandModule({
    type: CommandType.Modal,
    name: "tally-refresh-key",
    async execute(ctx, { params, deps: { "@sern/client": client, prisma } }) {
        const routeId = params?.split("/")[0];
        if (!routeId || !ctx.guildId) {
            return ctx.reply({
                content: "This Tally refresh request is invalid. No key was saved or displayed.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId } });
        if (
            !route ||
            route.guildId !== ctx.guildId ||
            route.setupChannelId !== ctx.channelId ||
            route.credentialId !== null ||
            route.credentialUserId !== null ||
            (ctx.isFromMessage() && route.setupMessageId !== ctx.message.id)
        ) {
            return ctx.reply({
                content: "This Tally control panel is no longer active. No key was saved or displayed.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const apiKey = ctx.fields.getTextInputValue("api-key").trim();
        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const result = await refreshTallyForm(client, prisma, route.id, apiKey);
            if (!result) {
                return ctx.editReply(
                    "A submission check is already running or the bot is still starting. Try again shortly. Your API key was not saved or displayed.",
                );
            }

            if (result.initialized && result.fetched === 0 && result.delivered === 0 && result.remaining === 0) {
                return ctx.editReply(
                    `Initial Tally sync complete. Existing submissions were skipped; new completed submissions will be checked.\n\nYour API key was used only for this refresh. It was not saved, logged, or displayed back to users.`,
                );
            }

            if (result.busy && result.fetched === 0 && result.remaining === 0) {
                return ctx.editReply(
                    "A Tally check is already running for this form. Try again shortly. Your API key was not saved or displayed.",
                );
            }

            if (result.fetched === 0 && result.delivered === 0 && result.failed === 0 && result.remaining === 0) {
                return ctx.editReply(
                    "No new completed submissions were found. Your API key was used only for this refresh; it was not saved, logged, or displayed back to users.",
                );
            }

            return ctx.editReply(
                `Tally refresh for \`${route.tallyFormId}\`: ${result.fetched} new response(s) fetched, ${result.delivered} delivered, ${result.failed} failed attempt(s), ${result.remaining} still queued.\n\nYour API key was used only for this refresh. It was not saved, logged, or displayed back to users.`,
            );
        } catch (error) {
            const reason = error instanceof Error ? error.message : "Unknown Tally error";
            const instructions = isTallyUnauthorizedError(error)
                ? `\n\n${TALLY_API_KEY_INSTRUCTIONS}`
                : "";
            return ctx.editReply(
                `The refresh failed: ${reason}\n\nYour API key was used only for this refresh. It was not saved, logged, or displayed back to users.${instructions}`,
            );
        }
    },
});
