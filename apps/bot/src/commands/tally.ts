import { commandModule, CommandType } from "@sern/handler";
import {
    ApplicationCommandOptionType,
    ChannelType,
    MessageFlags,
    PermissionFlagsBits,
} from "discord.js";
import {
    buildOneTimeFormSetupModal,
    getSavedTallyApiKey,
    publishTallySetupPanel,
    registerTallyForm,
} from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

const textChannelTypes: (ChannelType.GuildText | ChannelType.GuildAnnouncement)[] = [
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
];

export default commandModule({
    type: CommandType.Slash,
    name: "tally",
    description: "Configure Tally form submission destinations.",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
            defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
        }),
    ],
    options: [
        {
            name: "set-default",
            description: "Set the default destination for forms without a channel override.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "channel",
                    description: "Default submission channel",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: textChannelTypes,
                    required: true,
                },
            ],
        },
        {
            name: "clear-default",
            description: "Remove the server-wide default destination.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "set-form",
            description: "Register a Tally form and optionally override its destination.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "form_id",
                    description: "The form ID from Tally",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    min_length: 1,
                    max_length: 200,
                },
                {
                    name: "channel",
                    description: "Override channel (omit to use the server default)",
                    type: ApplicationCommandOptionType.Channel,
                    channel_types: textChannelTypes,
                    required: false,
                },
            ],
        },
        {
            name: "remove-form",
            description: "Stop tracking a Tally form in this server.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "form_id",
                    description: "The form ID from Tally",
                    type: ApplicationCommandOptionType.String,
                    required: true,
                    min_length: 1,
                    max_length: 200,
                },
            ],
        },
        {
            name: "list",
            description: "Show this server's Tally destinations and tracked forms.",
            type: ApplicationCommandOptionType.Subcommand,
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        if (!ctx.guild) {
            return ctx.reply({
                content: "This command can only be used inside a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const guild = ctx.guild;
        const guildId = guild.id;
        const subcommand = ctx.options.getSubcommand();

        const validateChannel = async (channel: NonNullable<ReturnType<typeof ctx.options.getChannel>>) => {
            if (
                (channel.type !== ChannelType.GuildText &&
                    channel.type !== ChannelType.GuildAnnouncement) ||
                !("send" in channel) ||
                !("permissionsFor" in channel) ||
                channel.guildId !== guildId
            ) {
                return false;
            }

            const botMember = await guild.members.fetchMe();
            return Boolean(
                channel.permissionsFor(botMember)?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                ]),
            );
        };

        if (subcommand === "set-default") {
            const channel = ctx.options.getChannel("channel", true);
            if (!(await validateChannel(channel))) {
                return ctx.reply({
                    content: "Choose a text channel in this server where I can view and send messages.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            await prisma.tallyGuildSettings.upsert({
                where: { guildId },
                update: { defaultChannelId: channel.id },
                create: { guildId, defaultChannelId: channel.id },
            });

            try {
                const inheritedRoutes = await prisma.tallyFormRoute.findMany({
                    where: { guildId, channelId: null },
                    select: { id: true },
                });
                for (const route of inheritedRoutes) {
                    await publishTallySetupPanel(ctx.client, prisma, route.id, channel.id);
                }
            } catch (error) {
                console.error(`[Tally] Default channel saved, but a setup panel could not be refreshed for guild ${guildId}:`, error);
                return ctx.reply({
                    content: `The default channel was saved as <#${channel.id}>, but I couldn't refresh every form's setup panel. Check my channel permissions and run \`/tally set-default\` again.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            return ctx.reply({
                content: `Tally forms without a channel override will post in <#${channel.id}>.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "clear-default") {
            const inheritingForms = await prisma.tallyFormRoute.count({
                where: { guildId, channelId: null },
            });
            if (inheritingForms > 0) {
                return ctx.reply({
                    content: `Cannot clear the default while ${inheritingForms} tracked form(s) inherit it. Set a channel override for those forms or remove them first.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            await prisma.tallyGuildSettings.upsert({
                where: { guildId },
                update: { defaultChannelId: null },
                create: { guildId, defaultChannelId: null },
            });

            return ctx.reply({
                content: "The server-wide Tally destination has been cleared.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (subcommand === "set-form") {
            const formId = ctx.options.getString("form_id", true).trim();
            if (!formId) {
                return ctx.reply({
                    content: "Enter a valid Tally form ID.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            const channel = ctx.options.getChannel("channel");
            if (channel && !(await validateChannel(channel))) {
                return ctx.reply({
                    content: "Choose a text channel in this server where I can view and send messages.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            let apiKey: string | null;
            try {
                apiKey = await getSavedTallyApiKey(prisma, ctx.user.id);
            } catch (error) {
                console.error(`[Tally] Failed to read the saved API key for user ${ctx.user.id}:`, error);
                const reason = error instanceof Error ? error.message : "Unknown credential error";
                return ctx.reply({
                    content: `I couldn't use your saved Tally key: ${reason} Replace it with \`/tally-key save\` or remove it with \`/tally-key remove\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }

            if (!apiKey) {
                return ctx.interaction.showModal(buildOneTimeFormSetupModal({
                    userId: ctx.user.id,
                    guildId,
                    formId,
                    channelId: channel?.id ?? null,
                }));
            }

            await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
            let registration: Awaited<ReturnType<typeof registerTallyForm>>;
            try {
                registration = await registerTallyForm(prisma, guild, {
                    formId,
                    apiKey,
                    channelId: channel?.id ?? null,
                    credentialUserId: ctx.user.id,
                });
            } catch (error) {
                console.error(`[Tally] Failed to register form ${formId}:`, error);
                const message = error instanceof Error ? error.message : "Unknown Tally error";
                return ctx.interaction.editReply(`I couldn't verify or register that form: ${message}`);
            }
            const { route, destinationChannelId } = registration;

            try {
                await publishTallySetupPanel(
                    ctx.client,
                    prisma,
                    route.id,
                    destinationChannelId,
                );
            } catch (error) {
                console.error(`[Tally] Form ${formId} was saved, but its setup panel could not be posted:`, error);
                return ctx.interaction.editReply(
                    `Form \`${formId}\` was registered, but I couldn't post its refresh panel. Check my channel permissions and run \`/tally set-form\` again.`,
                );
            }

            return ctx.interaction.editReply(
                channel
                    ? `Form \`${formId}\` will post submissions in <#${channel.id}>. Your saved API key was used; it remains encrypted in your profile and cannot be viewed here.`
                    : `Form \`${formId}\` is registered and will use the server default channel. Your saved API key was used; it remains encrypted in your profile and cannot be viewed here.`,
            );
        }

        if (subcommand === "remove-form") {
            const formId = ctx.options.getString("form_id", true).trim();
            const deleted = await prisma.tallyFormRoute.deleteMany({
                where: { tallyFormId: formId, guildId },
            });
            return ctx.reply({
                content: deleted.count
                    ? `Form \`${formId}\` is no longer tracked in this server.`
                    : `Form \`${formId}\` was not tracked in this server.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const [settings, routes] = await Promise.all([
            prisma.tallyGuildSettings.findUnique({ where: { guildId } }),
            prisma.tallyFormRoute.findMany({
                where: { guildId },
                orderBy: { tallyFormId: "asc" },
            }),
        ]);
        const defaultChannel = settings?.defaultChannelId
            ? `<#${settings.defaultChannelId}>`
            : "Not set";
        const routeLines = routes.slice(0, 25).map((route) =>
            `• \`${route.tallyFormId}\` → ${route.channelId ? `<#${route.channelId}> (override)` : defaultChannel}`,
        );
        const more = routes.length > 25 ? `\n…and ${routes.length - 25} more form(s).` : "";

        return ctx.reply({
            content: `**Default channel:** ${defaultChannel}\n**Tracked forms (${routes.length}):**\n${routeLines.join("\n") || "None"}${more}`,
            flags: MessageFlags.Ephemeral,
        });
    },
});
