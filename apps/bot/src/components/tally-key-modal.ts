import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    isTallyUnauthorizedError,
    saveTallyApiKey,
    TALLY_API_KEY_INSTRUCTIONS,
} from "#utils";

export default commandModule({
    type: CommandType.Modal,
    name: "tally-key-modal",
    async execute(ctx, { params, deps: { prisma } }) {
        if (params !== "save") {
            return ctx.reply({
                content: "This Tally key form is invalid. Run `/tally-key save` again.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const apiKey = ctx.fields.getTextInputValue("api-key").trim();
        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            await saveTallyApiKey(
                prisma,
                {
                    id: ctx.user.id,
                    username: ctx.user.username,
                    avatar: ctx.user.avatar,
                },
                apiKey,
            );
            return ctx.editReply(
                "Your Tally API key was validated and saved encrypted in your profile. It will never be shown again; use `/tally-key remove` to delete it.",
            );
        } catch (error) {
            console.error(`[Tally] Failed to validate or save the profile key for user ${ctx.user.id}:`, error);
            const reason = error instanceof Error ? error.message : "Unknown Tally error";
            const instructions = isTallyUnauthorizedError(error)
                ? `\n\n${TALLY_API_KEY_INSTRUCTIONS}`
                : "";
            return ctx.editReply(
                `Your Tally API key was not saved or displayed: ${reason}${instructions}`,
            );
        }
    },
});
