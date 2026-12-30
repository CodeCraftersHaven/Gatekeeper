import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, MessageFlags } from "discord.js";
import {
    buildTallyApiKeyModal,
    fetchTallyPlan,
    getSavedTallyApiKey,
    migrateLegacyTallyKey,
    removeSavedTallyApiKey,
    tallyCredentialChoices,
} from "#utils";

const credentialOption = {
    name: "key",
    description: "Select one of your saved keys",
    type: ApplicationCommandOptionType.String,
    required: true,
    autocomplete: true,
    command: {
        onEvent: [],
        async execute(ctx, { deps: { prisma } }) {
            return ctx.respond(await tallyCredentialChoices(prisma, ctx.user.id, ctx.options.getFocused()));
        },
    },
} as const;

export default commandModule({
    type: CommandType.Slash,
    name: "tally-key",
    description: "Manage your private Tally API keys.",
    options: [
        {
            name: "save",
            description: "Save a named Tally API key encrypted in your profile.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "access",
                    description: "Who can refresh without approval",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    choices: [
                        { name: "Only me", value: "owner" },
                        { name: "Selected members", value: "members" },
                        { name: "Everyone with channel access", value: "everyone" },
                    ],
                },
                {
                    name: "member",
                    description: "First member to allow (for selected members access)",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "manage",
            description: "Change who can use a saved key.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                credentialOption,
                {
                    name: "action",
                    description: "Set access or change the allowed member list",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    choices: [
                        { name: "Show access", value: "status" },
                        { name: "Only me", value: "owner" },
                        { name: "Selected members", value: "members" },
                        { name: "Everyone with channel access", value: "everyone" },
                        { name: "Add member", value: "add" },
                        { name: "Remove member", value: "remove" },
                    ],
                },
                {
                    name: "member",
                    description: "Member to add or remove",
                    type: ApplicationCommandOptionType.User,
                    required: false,
                },
            ],
        },
        {
            name: "pro",
            description: "Turn Tally Pro features on or off for a saved key.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                credentialOption,
                {
                    name: "enabled",
                    description: "Use Pro features with this key",
                    type: ApplicationCommandOptionType.Boolean,
                    required: true,
                },
            ],
        },
        {
            name: "remove",
            description: "Delete one of your saved API keys.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [credentialOption],
        },
        {
            name: "status",
            description: "Check whether you have saved API keys.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "help",
            description: "Learn how saved and one-time keys work.",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        const subcommand = ctx.options.getSubcommand();
        if (subcommand === "save") {
            const access = ctx.options.getString("access", true);
            if (!["owner", "members", "everyone"].includes(access)) {
                return ctx.reply({ content: "Choose a valid access setting.", flags: MessageFlags.Ephemeral });
            }
            const member = ctx.options.getUser("member");
            if (member && access !== "members") {
                return ctx.reply({ content: "Select a member only with selected-members access.", flags: MessageFlags.Ephemeral });
            }
            return ctx.interaction.showModal(buildTallyApiKeyModal(
                `tally-key-modal/save/${access}/${member?.id ?? "none"}`,
                "Save encrypted Tally key",
                "Encrypted in your profile; never shown again",
                true,
            ));
        }

        await migrateLegacyTallyKey(prisma, ctx.user.id);
        if (subcommand === "pro") {
            const id = ctx.options.getString("key", true);
            const enabled = ctx.options.getBoolean("enabled", true);
            await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
            const credential = await prisma.tallyCredential.findFirst({ where: { id, ownerId: ctx.user.id } });
            if (!credential) return ctx.interaction.editReply("That saved key was not found in your profile.");
            if (enabled) {
                try {
                    const apiKey = await getSavedTallyApiKey(prisma, credential.id);
                    if (!apiKey || await fetchTallyPlan(apiKey) === "FREE") {
                        return ctx.interaction.editReply("That key's Tally account is on the free plan.");
                    }
                } catch (error) {
                    const reason = error instanceof Error ? error.message : "Unknown Tally error";
                    return ctx.interaction.editReply(`I couldn't check that key's plan: ${reason}`);
                }
            }
            await prisma.tallyCredential.update({ where: { id }, data: { proEnabled: enabled } });
            return ctx.interaction.editReply(
                enabled
                    ? "Pro features are on for this key. Turn them on per form with `/tally pro`."
                    : "Pro features are off for this key.",
            );
        }
        if (subcommand === "remove") {
            const removed = await removeSavedTallyApiKey(prisma, ctx.user.id, ctx.options.getString("key", true));
            return ctx.reply({
                content: removed
                    ? "The key was removed. Its linked forms now require a one-time key for refresh."
                    : "That saved key was not found in your profile.",
                flags: MessageFlags.Ephemeral,
            });
        }
        if (subcommand === "manage") {
            const id = ctx.options.getString("key", true);
            const action = ctx.options.getString("action", true);
            const member = ctx.options.getUser("member");
            const credential = await prisma.tallyCredential.findFirst({ where: { id, ownerId: ctx.user.id } });
            if (!credential) return ctx.reply({ content: "That saved key was not found in your profile.", flags: MessageFlags.Ephemeral });
            if (action === "status") {
                const members = credential.allowedUsers.length
                    ? credential.allowedUsers.slice(0, 25).map((userId) => `<@${userId}>`).join(", ")
                    : "None";
                const extra = credential.allowedUsers.length > 25
                    ? ` and ${credential.allowedUsers.length - 25} more`
                    : "";
                return ctx.reply({
                    content: `Access: **${credential.access}**. Selected members: ${members}${extra}. Other members must request your approval.`,
                    allowedMentions: { parse: [] },
                    flags: MessageFlags.Ephemeral,
                });
            }
            if (action === "add" || action === "remove") {
                if (!member) return ctx.reply({ content: "Select a member to add or remove.", flags: MessageFlags.Ephemeral });
                const allowedUsers = action === "add"
                    ? [...new Set([...credential.allowedUsers, member.id])]
                    : credential.allowedUsers.filter((id) => id !== member.id);
                await prisma.tallyCredential.update({ where: { id }, data: { allowedUsers } });
            } else if (action === "owner" || action === "members" || action === "everyone") {
                await prisma.tallyCredential.update({ where: { id }, data: { access: action } });
            } else {
                return ctx.reply({ content: "Choose a valid action.", flags: MessageFlags.Ephemeral });
            }
            return ctx.reply({ content: "Your Tally key access settings were updated.", flags: MessageFlags.Ephemeral });
        }
        if (subcommand === "status") {
            const count = await prisma.tallyCredential.count({ where: { ownerId: ctx.user.id } });
            return ctx.reply({ content: `You have ${count} saved Tally key(s). Select a key in \`/tally-key manage\` to change access.`, flags: MessageFlags.Ephemeral });
        }
        return ctx.reply({
            content: "Use `/tally-key save` to store a key encrypted, or use a one-time key that is not saved. Select a saved key when registering a form. Use `/tally-key manage` to change access later.",
            flags: MessageFlags.Ephemeral,
        });
    },
});
