import { commandModule, CommandType } from "@sern/handler";
import { publishConfig, IntegrationContextType } from "#plugins";
import { buildShardsPayload } from "#utils";
import { PermissionFlagsBits } from "discord.js";

export default commandModule({
    type: CommandType.Slash,
    description: "View real-time health, latency, and resource metrics for all bot shards.",
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.Administrator,
            contexts: [IntegrationContextType.GUILD, IntegrationContextType.BOT_DM],
            integrationTypes: ["Guild", "User"],
        }),
    ],
    async execute(ctx) {
        await ctx.interaction.deferReply();
        return ctx.interaction.editReply(await buildShardsPayload(ctx.client, ctx.user.id, 0));
    },
});
