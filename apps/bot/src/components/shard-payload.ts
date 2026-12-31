import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { buildShardsPayload } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "sp",
    async execute(ctx, { params, deps: { "@sern/client": client } }) {
        const [ownerId, pageStr] = params!.split("/");

        if (ctx.user.id !== ownerId) {
            return ctx.reply({
                content: "❌ Only the user who ran `/shards` can control these buttons.",
                flags: MessageFlags.Ephemeral,
            });
        }

        await ctx.deferUpdate();

        const page = Number.parseInt(pageStr ?? "0", 10) || 0;
        return ctx.editReply(await buildShardsPayload(client, ownerId, page));
    },
});
