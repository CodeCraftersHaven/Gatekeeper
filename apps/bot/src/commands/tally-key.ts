import { commandModule, CommandType } from "@sern/handler";
import {
    ApplicationCommandOptionType,
    MessageFlags,
} from "discord.js";
import {
    buildTallyApiKeyModal,
    removeSavedTallyApiKey,
    TALLY_API_KEY_INSTRUCTIONS,
} from "#utils";

export default commandModule({
    type: CommandType.Slash,
    name: "tally-key",
    description: "Manage your private Tally API key.",
    options: [
        {
            name: "help",
            description: "Show instructions for creating and using a Tally API key.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "save",
            description: "Save your API key encrypted in your private profile.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "remove",
            description: "Delete your saved API key from your profile.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "status",
            description: "Check whether you have a saved API key.",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        const subcommand = ctx.options.getSubcommand();

        if (subcommand === "save") {
            return ctx.interaction.showModal(
                buildTallyApiKeyModal(
                    "tally-key-modal/save",
                    "Save encrypted Tally key",
                    "Encrypted in your profile; never shown again",
                ),
            );
        }

        if (subcommand === "remove") {
            const removed = await removeSavedTallyApiKey(prisma, ctx.user.id);
            return ctx.reply({
                content: removed
                    ? "Your saved Tally API key was removed. Future form setup and refresh actions will ask for a one-time key."
                    : "You don't have a saved Tally API key.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "status") {
            const profile = await prisma.user.findUnique({
                where: { id: ctx.user.id },
                select: { tallyApiKeyEncrypted: true },
            });
            return ctx.reply({
                content: profile?.tallyApiKeyEncrypted
                    ? "You have a saved Tally API key. It is encrypted in your profile and cannot be viewed. Use `/tally-key remove` to delete it."
                    : "You don't have a saved Tally API key. Form setup and refresh will ask for a one-time key, which is not saved.",
                flags: MessageFlags.Ephemeral,
            });
        }

        return ctx.reply({
            content: `${TALLY_API_KEY_INSTRUCTIONS}\n\n**Choose how to use your key:**\n• Run \`/tally-key save\` to store it encrypted in your profile. It cannot be viewed afterward and can be removed with \`/tally-key remove\`.\n• Otherwise, form setup and refresh will prompt for a one-time key. It is not saved to your profile, logged, or displayed back to users.`,
            flags: MessageFlags.Ephemeral,
        });
    },
});
