import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, ContainerBuilder, MessageFlags, PermissionFlagsBits, SeparatorBuilder, TextDisplayBuilder } from 'discord.js';
import { publishConfig, IntegrationContextType } from '#plugins';
import { buildLevelUpCard, buildRankCard, economyLabels, getUserRank, levelingMedals, levelFromTotalXp, processLevelRankChange, resetWeeklyLeveling, settleWeeklyLeveling } from '#utils';

export default commandModule({
    type: CommandType.Slash,
    name: 'leveling',
    description: 'View your rank, level, or the weekly XP leaderboard.',
    plugins: [publishConfig({ defaultMemberPermissions: PermissionFlagsBits.UseApplicationCommands, contexts: [IntegrationContextType.GUILD], integrationTypes: ['Guild'] })],
    options: [
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'level',
            description: 'View your level card.',
            options: [{ type: ApplicationCommandOptionType.User, name: 'member', description: 'Member to check.', required: false }],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'rank',
            description: 'View a rank card.',
            options: [{ type: ApplicationCommandOptionType.User, name: 'member', description: 'Member to check.', required: false }],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'leaderboard',
            description: 'View the server XP leaderboard.',
        },
    ],
    async execute(ctx, { deps }) {
        if (!ctx.inGuild || !ctx.guildId) return ctx.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        const prisma = deps.prisma;
        const serverId = ctx.guildId;
        const { currencyName } = await economyLabels(deps.prisma, serverId);
        const subcommand = ctx.options.getSubcommand(true);

        const levelSettings = await prisma.levelSettings.findUnique({ where: { gID: serverId } });
        if (!levelSettings?.enabled) return ctx.reply({ content: 'The leveling system is not enabled in this server.', flags: MessageFlags.Ephemeral });
        if (levelSettings.channel !== ctx.channelId) return ctx.reply({ content: `Leveling commands can only be used in <#${levelSettings.channel}>.`, flags: MessageFlags.Ephemeral });
        await resetWeeklyLeveling(deps.prisma, serverId);

        if (subcommand === 'rank' || subcommand === 'level') {
            const target = await ctx.guild?.members.fetch(ctx.options.getUser('member')?.id ?? ctx.userId);
            const entry = await prisma.levelUser.findUnique({ where: { userId_serverId: { userId: target?.id!, serverId } } });
            const totalXp = entry?.xp ?? 0;
            if (subcommand === 'level') {
                const level = levelFromTotalXp(totalXp).level;
                return ctx.reply({
                    files: [await buildLevelUpCard({
                        username: target?.user.username ?? '',
                        avatarUrl: target?.displayAvatarURL({ extension: 'png', size: 256 })!,
                        previousLevel: Math.max(0, level - 1),
                        newLevel: level,
                        userStatus: target?.presence?.status ?? 'online',
                    })],
                });
            }
            const rank = await getUserRank(prisma, serverId, totalXp);
            return ctx.reply({
                files: [await buildRankCard({
                    username: target?.user.username ?? '',
                    avatarUrl: target?.displayAvatarURL({ extension: 'png', size: 256 })!,
                    totalXp,
                    rank,
                    userStatus: target?.presence?.status ?? 'online',
                })],
            });
        }

        const top = await prisma.levelUser.findMany({ where: { serverId, weeklyXp: { gt: 0 } }, orderBy: { weeklyXp: 'desc' }, take: 10 });
        if (!top.length) return ctx.reply({ content: 'No one has earned any XP yet.', flags: MessageFlags.Ephemeral });
        await ctx.interaction.deferReply();
        const changes = await settleWeeklyLeveling(prisma, serverId, levelSettings, top);
        if (ctx.guild) {
            for (const change of changes) {
                await processLevelRankChange(prisma, ctx.guild, levelSettings, change.userId, change.previousXp, change.currentXp, undefined, ctx.channelId);
            }
        }
        const xpRewards = [levelSettings.firstReward, levelSettings.secondReward, levelSettings.thirdReward];
        const container = new ContainerBuilder()
            .addTextDisplayComponents(
                new TextDisplayBuilder()
                    .setContent(`## 🏆 Weekly XP leaderboard\nTop 3 earn XP: ${xpRewards.join(' / ')}. Everyone in the top 10 earns ${levelSettings.participantReward} ${currencyName}.`)
            );
        for (let index = 0; index < top.length; index++)
            container.addSeparatorComponents(new SeparatorBuilder())
                .addTextDisplayComponents(
                    new TextDisplayBuilder()
                        .setContent(`${levelingMedals[index] ?? `**#${index + 1}**`} <@${top[index].userId}> • **${top[index].weeklyXp.toLocaleString()} XP** • **${levelSettings.participantReward} ${currencyName}**${index < 3 ? ` • **+${xpRewards[index]} XP**` : ''}`)
                );
        return ctx.interaction.editReply({ components: [container], flags: MessageFlags.IsComponentsV2 });
    },
});
