import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { consumeTallyConfirmation, describeTallyError } from "@gatekeeper/tally-api";

export default commandModule({
    type: CommandType.Button,
    name: "tally-confirm",
    async execute(ctx, { params }) {
        const [token, answer] = params?.split("/") ?? [];
        const run = token ? consumeTallyConfirmation(token, ctx.user.id) : null;
        if (!run) {
            return ctx.reply({ content: "This confirmation has expired. Run the command again.", flags: MessageFlags.Ephemeral });
        }
        if (answer !== "yes") return ctx.update({ content: "Cancelled.", components: [] });

        await ctx.deferUpdate();
        let result;
        try {
            result = await run();
        } catch (error) {
            result = describeTallyError(error);
        }
        return ctx.editReply({ content: result, components: [], allowedMentions: { parse: [] } });
    },
});
