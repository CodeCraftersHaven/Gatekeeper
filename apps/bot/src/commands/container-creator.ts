import { commandModule, CommandType } from "@sern/handler";
import {
    MessageFlags,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    GuildMember,
} from "discord.js";
import { publishConfig, IntegrationContextType } from "#plugins";

export default commandModule({
    type: CommandType.Slash,
    description: "Create a new container to send to any channel of your choosing.",
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.Administrator,
            contexts: [IntegrationContextType.GUILD, IntegrationContextType.BOT_DM],
            integrationTypes: ["Guild", "User"],
        }),
    ],
    options: [
        {
            name: "container-name",
            description: "The name of the container to create.",
            type: 3,
            required: true,
            max_length: 30
        },
        {
            name: "guild-id",
            description: "The ID of the guild where the container will be created.",
            type: 3,
            required: false,
        },
        {
            name: "channel-id",
            description: "The ID of the channel where the container will be sent.",
            type: 3,
            required: false,
        },
    ],
    async execute(ctx) {
        const { options, guild, user } = ctx;
        const member = ctx.member as GuildMember;
        const isGuildCommand = guild !== null;
        const targetGuildId = isGuildCommand ? guild.id : options.getString("guild-id");
        const targetChannelId = options.getString("channel-id") ?? (isGuildCommand ? ctx.channel?.id : null);
        
        if (!targetGuildId) {
            return ctx.reply({
                content:
                    "❌ Guild ID is required for user-installed app commands. Please provide the Guild ID.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (isGuildCommand && !member?.permissions.has(PermissionFlagsBits.Administrator)) {
            return ctx.reply({
                content: "❌ You need Administrator permissions to create containers.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!isGuildCommand) {
            try {
                const targetGuild = await ctx.client.guilds.fetch(targetGuildId);

                if (!targetGuild) {
                    return ctx.reply({
                        content: `❌ I am not a member of guild \`${targetGuildId}\`.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const targetMember = await targetGuild.members.fetch(user.id).catch(() => null);
                if (
                    !targetMember ||
                    !targetMember.permissions.has(PermissionFlagsBits.Administrator)
                ) {
                    return ctx.reply({
                        content: `❌ You need Administrator permissions in guild \`${targetGuildId}\`.`,
                        flags: MessageFlags.Ephemeral,
                    });
                }
            } catch (error) {
                return ctx.reply({
                    content: `❌ Failed to verify guild access. Make sure the bot is in the guild.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        if (isGuildCommand) {
            try {
                const channel = targetChannelId ? await ctx.client.channels.fetch(targetChannelId).catch(() => null) : null;

                if (!channel || !("permissionsFor" in channel)) {
                    return ctx.reply({
                        content: "❌ This command must be used in a guild text channel.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const userPermissions = channel.permissionsFor(member);
                if (!userPermissions?.has(PermissionFlagsBits.ViewChannel)) {
                    return ctx.reply({
                        content: "❌ You don't have permission to view this channel.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const botMember = await guild!.members.fetchMe().catch(() => null);
                if (!botMember) {
                    return ctx.reply({
                        content: "❌ I am not a member of this guild.",
                        flags: MessageFlags.Ephemeral,
                    });
                }

                const botPermissions = channel.permissionsFor(botMember);
                if (!botPermissions?.has(PermissionFlagsBits.SendMessages)) {
                    return ctx.reply({
                        content: "❌ I don't have permission to send messages in this channel.",
                        flags: MessageFlags.Ephemeral,
                    });
                }
            } catch (error) {
                return ctx.reply({
                    content: "❌ Failed to verify channel permissions.",
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        const containerName = ctx.interaction.options.getString("container-name", true);
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
                .setCustomId(`cb/${targetGuildId}/${targetChannelId}/${containerName}`)
                .setLabel("Create Container")
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId('cb/no')
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Danger)
        );

        await ctx.reply({
            embeds: [
                {
                    title: "🎨 Container Creator",
                    description:
                        "Create a container to send to any channel of your choosing. You can customize the title, description, colors, images, and more!",
                    color: 0x5865f2,
                    fields: [
                        {
                            name: "What is a Container?",
                            value: "Containers are embeds with extended features including titles, descriptions, images, galleries, and custom fields.",
                            inline: false,
                        },
                        {
                            name: "Features",
                            value: "• Add multiple components (Text, Sections, Separators, Galleries)\n• Reorder and remove components in real-time\n• See a live preview as you build\n• Send to any channel you manage",
                            inline: false,
                        },
                    ],
                    footer: {
                        text: `Formerly known as Embed Builder • Created by ${user.username}`,
                        icon_url: user.displayAvatarURL(),
                    },
                },
            ],
            components: [row],
            flags: isGuildCommand ? MessageFlags.Ephemeral : undefined,
        });
    },
});
