import { commandModule, CommandType } from "@sern/handler";
import {
    ActionRowBuilder,
    ApplicationCommandOptionType,
    ContainerBuilder,
    GuildMember,
    MessageFlags,
    PermissionFlagsBits,
    SeparatorSpacingSize,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
} from "discord.js";
import { publishConfig, IntegrationContextType } from "#plugins";

export default commandModule({
    type: CommandType.Slash,
    description: "List and edit saved or previously sent containers.",
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.Administrator,
            contexts: [IntegrationContextType.GUILD, IntegrationContextType.BOT_DM, IntegrationContextType.PRIVATE_CHANNEL],
            integrationTypes: ["Guild", "User"],
        }),
    ],
    options: [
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
                                    ? { name: guild.name, value: guild.id }
                                    : null;
                            }));
                            choices.push(...batch.filter((choice): choice is { name: string; value: string } => choice !== null));
                        }
                        return ctx.respond(choices.slice(0, 25));
                    }
                },
            },
            required: false,
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        const { options, guild, user } = ctx;
        const member = ctx.member as GuildMember | null;
        const isGuildCommand = guild !== null;
        const targetGuildId = options.getString("guild") ?? (isGuildCommand ? guild.id : null);

        if (!targetGuildId) {
            return ctx.reply({
                content: "❌ Guild ID is required when running this command in DMs.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (isGuildCommand && !member?.permissions.has(PermissionFlagsBits.Administrator)) {
            return ctx.reply({
                content: "❌ You need Administrator permissions to manage containers.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!isGuildCommand) {
            const targetGuild = await ctx.client.guilds.fetch(targetGuildId).catch(() => null);
            const targetMember = targetGuild
                ? await targetGuild.members.fetch(user.id).catch(() => null)
                : null;

            if (!targetMember?.permissions.has(PermissionFlagsBits.Administrator)) {
                return ctx.reply({
                    content: `❌ You need Administrator permissions in guild \`${targetGuildId}\`.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        }

        const containers = await prisma.container.findMany({
            where: {
                guildId: targetGuildId,
                OR: [{ isSaved: true }, { messageId: { not: null } }],
            },
            orderBy: { updatedAt: "desc" },
            take: 25,
        });

        if (containers.length === 0) {
            return ctx.reply({
                content: "📭 No saved or sent containers were found for this server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const lines = containers.map((c, idx) => {
            const status = c.messageId
                ? `Sent in <#${c.channelId}>`
                : "Saved Template";
            const blockCount = Array.isArray(c.blocks) ? c.blocks.length : 0;
            return `**${idx + 1}. ${c.name}** (\`${c.id}\`)\n-# ${status} • ${blockCount} block${blockCount === 1 ? "" : "s"} • <t:${Math.floor(c.updatedAt.getTime() / 1000)}:R>`;
        });

        const listContainer = new ContainerBuilder()
            .setAccentColor(0x5865f2)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent("## 📦 Saved & Sent Containers")
            )
            .addSeparatorComponents((sep) =>
                sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
            )
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join("\n\n")));

        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId(`cl/${targetGuildId}`)
            .setPlaceholder("✏️ Select a container to edit or re-send...")
            .setMaxValues(1)
            .addOptions(
                containers.map((c) => ({
                    label: c.name.slice(0, 100),
                    value: c.id,
                    description: c.messageId
                        ? `Edit live message in #${c.name}`
                        : "Open saved template in builder",
                    emoji: c.messageId ? "📨" : "📩",
                }))
            );

        return ctx.reply({
            flags: MessageFlags.IsComponentsV2 | (isGuildCommand ? MessageFlags.Ephemeral : 0),
            components: [
                listContainer,
                new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu),
            ],
        });
    },
});