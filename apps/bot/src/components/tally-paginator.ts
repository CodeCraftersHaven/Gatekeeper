import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { turnTallyPage } from "@gatekeeper/tally-api";
import { buildTallyPaginator } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "tally",
    async execute(ctx, { params }) {
        const [submissionId, action] = params?.split("/") ?? [];
        if (!submissionId || (action !== "previous" && action !== "next")) {
            return ctx.reply({
                content: "This Tally paginator control is invalid.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const page = await turnTallyPage(submissionId, ctx.message.id, ctx.guildId, action === "next" ? 1 : -1);
        if (!page) {
            return ctx.reply({
                content: "This Tally submission is no longer available.",
                flags: MessageFlags.Ephemeral,
            });
        }

        return ctx.update(buildTallyPaginator(page));
    },
});
