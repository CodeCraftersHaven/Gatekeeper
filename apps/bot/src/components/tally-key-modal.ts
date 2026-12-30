import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    isTallyUnauthorizedError,
    saveTallyApiKey,
    TALLY_API_KEY_INSTRUCTIONS,
    tallyKeyProPrompt,
} from "#utils";

export default commandModule({
    type: CommandType.Modal,
    name: "tally-key-modal",
    async execute(ctx, { params, deps: { prisma } }) {
        const [action, access, memberId] = params?.split("/") ?? [];
        if (
            action !== "save" ||
            (access !== "owner" && access !== "members" && access !== "everyone") ||
            !memberId ||
            (memberId !== "none" && (access !== "members" || !/^\d{1,20}$/.test(memberId)))
        ) {
            return ctx.reply({
                content: "This Tally key form is invalid. Run `/tally-key save` again.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const apiKey = ctx.fields.getTextInputValue("api-key").trim();
        const nickname = ctx.fields.getTextInputValue("nickname").trim();
        if (!nickname || nickname.startsWith("Legacy key (")) {
            return ctx.reply({
                content: "Enter a non-empty nickname that does not start with `Legacy key (`.",
                flags: MessageFlags.Ephemeral,
            });
        }
        await ctx.deferReply({ flags: MessageFlags.Ephemeral });
        try {
            const credentialId = await saveTallyApiKey(
                prisma,
                {
                    id: ctx.user.id,
                    username: ctx.user.username,
                    avatar: ctx.user.avatar,
                },
                apiKey,
                nickname,
                access,
                memberId === "none" ? [] : [memberId],
            );
            const prompt = await tallyKeyProPrompt(apiKey, credentialId);
            return ctx.editReply({
                content: `Your Tally API key was validated and saved encrypted in your profile. It will never be shown again. Use \`/tally-key manage\` to change access.${prompt ? `\n\n${prompt.text}` : ""}`,
                components: prompt?.components ?? [],
            });
        } catch (error) {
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
