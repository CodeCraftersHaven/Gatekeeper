import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";
import { buildLiveStatusPayload } from "#utils";

export default commandModule({
    type: CommandType.Button,
    name: "lr",
    async execute(ctx, { deps: { prisma } }) {
        if (!ctx.guildId) return;

        await ctx.deferUpdate();

        try {
            const payload = await buildLiveStatusPayload(prisma, ctx.guildId);
            await ctx.editReply(payload);
        } catch (err) {
            console.error("[LiveStatusButton] Failed to refresh:", err);
            await ctx.followUp({
                content: "Could not refresh live status right now.",
                flags: MessageFlags.Ephemeral,
            });
        }
    },
});
