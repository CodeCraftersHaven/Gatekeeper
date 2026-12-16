import { commandModule, CommandType } from "@sern/handler";
import {
    MessageFlags,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    GuildMember,
    Guild,
} from "discord.js";
import { publishConfig, IntegrationContextType } from "#plugins";
import { ApplicationCommandOptionType } from "#utils";

async function channelPermissionError(guild: Guild, channelId: string | null, member: GuildMember) {
    if (!channelId) return "❌ A channel ID is required.";
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !("permissionsFor" in channel)) {
        return "❌ This command must target a guild text channel.";
    }

    const userPermissions = channel.permissionsFor(member);
    if (!userPermissions?.has(PermissionFlagsBits.ViewChannel)) {
        return "❌ You don't have permission to view this channel.";
    }
    if (!userPermissions.has(PermissionFlagsBits.ManageChannels)) {
        return "❌ You need Manage Channels permission in the target channel.";
    }

    const botMember = await guild.members.fetchMe({ force: true, cache: false }).catch(() => null);
    if (!botMember) return "❌ I am not a member of this guild.";
    const botPermissions = channel.permissionsFor(botMember);
    if (!botPermissions?.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.SendMessages)) {
        return "❌ I need View Channel, Manage Channels, and Send Messages permissions in the target channel.";
    }
    return null;
}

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
            type: ApplicationCommandOptionType.String,
            required: true,
            max_length: 30
        },
        {
            name: "guild",
            description: "The guild where the container will be created.",
            type: ApplicationCommandOptionType.String,
            autocomplete: true,
            command: {
                onEvent: [],
                execute: async (ctx) => {
                    const { options, client } = ctx;
                    const focusedOption = options.getFocused(true);
                    const userId = ctx.user.id;

                    if (focusedOption.name === "guild") {
                        const guilds = await client.guilds.fetch();
                        const search = focusedOption.value.toLowerCase();
                        const candidates = guilds.filter((guild) => guild.name.toLowerCase().includes(search));
                        const choices: Array<{ name: string; value: string }> = [];
                        const candidateGuilds = [...candidates.values()];
                        for (let index = 0; index < candidateGuilds.length && choices.length < 25; index += 10) {
                            const batch = await Promise.all(candidateGuilds.slice(index, index + 10).map(async (guild) => {
                                const fullGuild = await client.guilds.fetch(guild.id).catch(() => null);
                                const member = fullGuild
                                    ? await fullGuild.members.fetch({ user: userId, force: true, cache: false }).catch(() => null)
                                    : null;
                                return member?.permissions.has(PermissionFlagsBits.Administrator)
                                    ? { name: guild.icon + " " + guild.name, value: guild.id }
                                    : { name: "No Guilds In Common", value: "no_guilds" };
                            }));
                            choices.push(...batch.filter((choice): choice is { name: string; value: string } => choice !== null));
                        }
                        return ctx.respond(choices.slice(0, 25));
                    }
                },
            },
            required: false,
        },
        {
            name: "channel",
            description: "The channel where the container will be sent.",
            type: ApplicationCommandOptionType.String,
            autocomplete: true,
            command: {
                onEvent: [],
                execute: async (ctx) => {
                    const { options, client } = ctx;
                    const focusedOption = options.getFocused(true);
                    const userId = ctx.user.id;

                    if (focusedOption.name === "channel") {
                        const guildId = options.getString("guild") ?? ctx.guild?.id;
                        if (!guildId) return ctx.respond([]);

                        const guild = await client.guilds.fetch(guildId).catch(() => null);
                        if (!guild) return ctx.respond([]);

                        const member = await guild.members.fetch({ user: userId, force: true, cache: false }).catch(() => null);
                        if (!member?.permissions.has(PermissionFlagsBits.Administrator)) return ctx.respond([]);

                        const botMember = await guild.members.fetchMe({ force: true, cache: false }).catch(() => null);
                        if (!botMember) return ctx.respond([]);
                        const channels = await guild.channels.fetch();
                        const filteredChannels = channels.filter((channel) =>
                            channel?.isTextBased()
                            && channel.permissionsFor(member)?.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ManageChannels)
                            && channel.permissionsFor(botMember)?.has(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels)
                        );

                        const choices = filteredChannels.map((channel) => ({
                            name: channel ? channel.name : "No channels available",
                            value: channel?.id ?? "no_channels",
                        }));

                        const filteredChoices = choices.filter((choice) =>
                            choice.name.toLowerCase().includes(focusedOption.value.toLowerCase())
                        );

                        return ctx.respond(filteredChoices.slice(0, 25));
                    }
                },
            },
            required: false,
        }
    ],
    async execute(ctx) {
        const { options, guild, user } = ctx;
        const member = ctx.member as GuildMember;
        const isGuildCommand = guild !== null;
        const targetGuildId = options.getString("guild") ?? (isGuildCommand ? guild.id : options.getString("guild"));
        const targetChannelId = isGuildCommand ? ctx.channel!.id : options.getString("channel")

        if (!targetGuildId) {
            return ctx.reply({
                content:
                    "❌ Guild ID is required for user-installed app commands. Please provide the Guild ID.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (targetGuildId === "no_guilds") {
            return ctx.reply({
                content: "❌ You don't have Administrator permissions in any guilds that I am a member of.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (targetChannelId === "no_channels") {
            return ctx.reply({
                content: "❌ No channels available for container creation in the specified guild.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetGuild = isGuildCommand && guild.id === targetGuildId
            ? guild
            : await ctx.client.guilds.fetch(targetGuildId).catch(() => null);
        if (!targetGuild) {
            return ctx.reply({
                content: `❌ I am not a member of guild \`${targetGuildId}\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        const targetMember = isGuildCommand && targetGuild.id === guild.id
            ? member
            : await targetGuild.members.fetch({ user: user.id, force: true, cache: false }).catch(() => null);
        if (!targetMember?.permissions.has(PermissionFlagsBits.Administrator)) {
            return ctx.reply({
                content: `❌ You need Administrator permissions in guild \`${targetGuildId}\`.`,
                flags: MessageFlags.Ephemeral,
            });
        }

        try {
            const permissionError = await channelPermissionError(targetGuild, targetChannelId, targetMember);
            if (permissionError) {
                return ctx.reply({ content: permissionError, flags: MessageFlags.Ephemeral });
            }
        } catch (error) {
            return ctx.reply({
                content: "❌ Failed to verify channel permissions.",
                flags: MessageFlags.Ephemeral,
            });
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
