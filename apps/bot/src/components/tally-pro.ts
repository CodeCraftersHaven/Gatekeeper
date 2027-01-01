import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { answerTallyProPrompt } from "@gatekeeper/tally-api";

export default commandModule({
    type: CommandType.Button,
    name: "tally-pro",
    async execute(ctx, { params }) {
        const [kind, id, answer] = params?.split("/") ?? [];
        const enabled = answer === "yes";
        const invalid = () => ctx.reply({ content: "You can't change this setting.", flags: MessageFlags.Ephemeral });
        if (!id || (kind !== "key" && kind !== "form") || (answer !== "yes" && answer !== "no")) return invalid();

        const applied = await answerTallyProPrompt({
            kind,
            id,
            enabled,
            userId: ctx.user.id,
            guildId: ctx.guildId,
            canManageGuild: Boolean(ctx.memberPermissions?.has(PermissionFlagsBits.ManageGuild)),
        });
        if (!applied) return invalid();

        let content: string;
        if (kind === "form") {
            content = enabled ? "Pro features are on for this form." : "Pro features are off for this form.";
        } else {
            content = enabled
                ? "Pro features are on for this key. Choose them per form with `/tally set-form` or `/tally pro`."
                : "Pro features are off for this key. You can change that with `/tally-key pro`.";
        }
        return ctx.update({ content, components: [] });
    },
});
