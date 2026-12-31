import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import {
    consumePendingFormSetup,
    publishTallySetupPanel,
    registerTallyForm,
    tallyFormProPrompt,
} from "#utils";

export default commandModule({
    type: CommandType.Modal,
    name: "tally-set-form-key",
    async execute(ctx, { params, deps: { "@sern/client": client, prisma } }) {
        const setup = ctx.guildId
            ? consumePendingFormSetup(params ?? "", ctx.user.id, ctx.guildId)
            : null;
        if (!setup || !ctx.guild) {
            return ctx.reply({
                content: "This one-time form setup expired or is no longer valid. No key was saved. Run `/tally set-form` again.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const apiKey = ctx.fields.getTextInputValue("api-key").trim();
        await ctx.deferReply({ flags: MessageFlags.Ephemeral });

        let registration;
        try {
            registration = await registerTallyForm(prisma, ctx.guild, {
                formId: setup.formId,
                apiKey,
                channelId: setup.channelId,
                credentialUserId: null,
                credentialId: null,
            });
        } catch (error) {
            const reason = error instanceof Error ? error.message : "Unknown Tally error";
            return ctx.editReply(
                `I couldn't verify or register that form: ${reason}\n\nYour API key was used only for this request. It was not saved, logged, or displayed back to users.`,
            );
        }

        try {
            await publishTallySetupPanel(
                client,
                prisma,
                registration.route.id,
                registration.destinationChannelId,
            );
        } catch {
            return ctx.editReply(
                `Form \`${setup.formId}\` was registered, but I couldn't post its refresh panel. Check my channel permissions and run \`/tally set-form\` again.\n\nYour API key was used only for setup; it was not saved, logged, or displayed back to users.`,
            );
        }

        const prompt = await tallyFormProPrompt(prisma, apiKey, registration.route);
        return ctx.editReply({
            content: `Form \`${setup.formId}\` is registered. ${registration.webhookNote} Your API key was used only for setup; it was not saved, logged, or displayed back to users. Refreshes will ask for a key each time unless you save one with \`/tally-key save\`.${prompt ? `\n\n${prompt.text} With a one-time key, unfinished responses appear only when you refresh.` : ""}`,
            components: prompt?.components ?? [],
        });
    },
});
