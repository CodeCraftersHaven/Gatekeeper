import { commandModule, CommandType } from "@sern/handler";
import { MessageFlags } from "discord.js";

export default commandModule({
    type: CommandType.Button,
    name: "lr",
    async execute(ctx, { deps }) {
        if (!ctx.inGuild()) return;

        await ctx.deferUpdate();

        try {
            await deps.sticky.refreshLiveStatus(ctx);
        } catch (err) {
            console.error("[LiveStatusButton] Failed to refresh:", err);
            await ctx.followUp({
                content: "Could not refresh live status right now.",
                flags: MessageFlags.Ephemeral,
            });
        }
    },
});
