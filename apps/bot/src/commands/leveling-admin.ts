import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, GuildMember, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { IntegrationContextType, publishConfig } from '#plugins';

const rankOption = {
    type: ApplicationCommandOptionType.Integer as const,
    name: 'rank',
    description: 'Rank number, starting at 1.',
    required: true as const,
    min_value: 1,
    max_value: 250,
};

export default commandModule({
    type: CommandType.Slash,
    name: 'leveling-admin',
    description: 'Configure leveling rank intervals and roles.',
    plugins: [publishConfig({ defaultMemberPermissions: PermissionFlagsBits.Administrator, contexts: [IntegrationContextType.GUILD], integrationTypes: ['Guild'] })],
    options: [
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'interval',
            description: 'Set the number of levels in each rank.',
            options: [{ type: ApplicationCommandOptionType.Integer, name: 'levels', description: 'Levels per rank.', required: true, min_value: 1, max_value: 1000 }],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'use-role',
            description: 'Use an existing role for a rank.',
            options: [rankOption, { type: ApplicationCommandOptionType.Role, name: 'role', description: 'Existing role to award.', required: true }],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'create-role',
            description: 'Create a role for a rank.',
            options: [rankOption, { type: ApplicationCommandOptionType.String, name: 'name', description: 'Name for the new role.', required: true, min_length: 1, max_length: 100 }],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'remove',
            description: 'Remove a rank role configuration without deleting the role.',
            options: [rankOption],
        },
        {
            type: ApplicationCommandOptionType.Subcommand,
            name: 'list',
            description: 'List configured rank roles and level ranges.',
            options: [{ type: ApplicationCommandOptionType.Integer, name: 'page', description: 'Page number.', required: false, min_value: 1 }],
        },
    ],
    async execute(ctx, { deps }) {
        if (!ctx.inGuild || !ctx.guildId || !ctx.guild) return ctx.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        if (!(ctx.member as GuildMember).permissions.has(PermissionFlagsBits.Administrator)) return ctx.reply({ content: 'Administrator permission is required.', flags: MessageFlags.Ephemeral });
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const reply = (content: string) => ctx.interaction.editReply({ content, allowedMentions: { parse: [] } });
        const guild = ctx.guild;
        const guildId = ctx.guildId;
        const prisma = deps.prisma;
        const action = ctx.options.getSubcommand(true);

        try {
            if (action === 'interval') {
                const levelsPerRank = ctx.options.getInteger('levels', true);
                await prisma.levelSettings.upsert({ where: { gID: guildId }, update: { levelsPerRank }, create: { gID: guildId, levelsPerRank } });
                return reply(`Each rank now spans ${levelsPerRank} levels, starting at level 1. Earned roles are retained.`);
            }
            if (action === 'list') {
                const page = ctx.options.getInteger('page') ?? 1;
                const settings = await prisma.levelSettings.findUnique({ where: { gID: guildId } });
                const levels = settings?.levelsPerRank ?? 10;
                const ranks = await prisma.levelRank.findMany({ where: { gID: guildId }, orderBy: { rank: 'asc' }, skip: (page - 1) * 15, take: 15 });
                const lines = ranks.map(({ rank, roleId }) => `Rank ${rank}: levels ${(rank - 1) * levels + 1}–${rank * levels} · <@&${roleId}>`);
                return reply(`Levels per rank: ${levels}\n${lines.length ? lines.join('\n') : 'No rank roles on this page.'}`);
            }
            const rank = ctx.options.getInteger('rank', true);
            if (action === 'remove') {
                const deleted = await prisma.levelRank.deleteMany({ where: { gID: guildId, rank } });
                return reply(deleted.count ? `Rank ${rank} configuration removed. Existing roles were not removed or deleted.` : `Rank ${rank} has no configured role.`);
            }

            const me = await guild.members.fetchMe();
            if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) return reply('The bot needs Manage Roles permission to create or assign rank roles.');
            await prisma.levelSettings.upsert({ where: { gID: guildId }, update: {}, create: { gID: guildId } });
            if (action === 'use-role') {
                const selected = ctx.options.getRole('role', true);
                const role = await guild.roles.fetch(selected.id);
                if (!role || role.id === guildId || role.managed || !role.editable) return reply('Choose an existing, non-managed role below the bot’s highest role.');
                const duplicate = await prisma.levelRank.findUnique({ where: { gID_roleId: { gID: guildId, roleId: role.id } } });
                if (duplicate && duplicate.rank !== rank) return reply(`That role is already configured for Rank ${duplicate.rank}.`);
                await prisma.levelRank.upsert({ where: { gID_rank: { gID: guildId, rank } }, update: { roleId: role.id }, create: { gID: guildId, rank, roleId: role.id } });
                return reply(`Rank ${rank} will award <@&${role.id}>. Its permissions were not changed.`);
            }
            if (action === 'create-role') {
                const name = ctx.options.getString('name', true).trim();
                if (!name) return reply('Enter a non-empty role name.');
                const role = await guild.roles.create({ name, permissions: [], reason: `Leveling rank ${rank}` });
                try {
                    await prisma.levelRank.upsert({ where: { gID_rank: { gID: guildId, rank } }, update: { roleId: role.id }, create: { gID: guildId, rank, roleId: role.id } });
                } catch (error) {
                    await role.delete('Rank configuration could not be saved').catch(cleanupError => console.error(`[Leveling] Failed to remove role ${role.id} after a configuration error:`, cleanupError));
                    throw error;
                }
                return reply(`Created <@&${role.id}> for Rank ${rank} with no permissions.`);
            }
            return reply('Unknown leveling action.');
        } catch (error) {
            console.error(`[Leveling] Failed to configure ranks in ${guildId}:`, error);
            return reply('Could not update rank configuration. Check the bot permissions and try again.');
        }
    },
});
