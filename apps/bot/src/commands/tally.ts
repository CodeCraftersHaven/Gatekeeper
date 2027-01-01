import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, MessageFlags } from "discord.js";
import { buildTallyApiKeyModal, openTallyPanelReply } from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

export default commandModule({
    type: CommandType.Slash,
    name: "tally",
    description: "Manage your Tally forms.",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
        }),
    ],
    options: [
        {
            name: "apikey",
            description: "Your Tally API key (not saved unless you choose to). Leave empty to type it or go without.",
            type: ApplicationCommandOptionType.String,
            required: false,
        },
    ],
    async execute(ctx) {
        const interaction = ctx.interaction;
        if (!interaction.inCachedGuild()) {
            return ctx.reply({ content: "Use this command in a server.", flags: MessageFlags.Ephemeral });
        }
        const apiKey = ctx.options.getString("apikey")?.trim();
        if (!apiKey) {
            return interaction.showModal(buildTallyApiKeyModal(
                "tally-panel",
                "Open your Tally panel",
                "Leave empty to only view posted responses",
                false,
            ));
        }
        return openTallyPanelReply(interaction, apiKey);
    },
});
