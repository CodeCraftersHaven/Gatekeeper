import { commandModule, CommandType } from '@sern/handler';
import { MessageFlags, PermissionFlagsBits } from 'discord.js';
import { IntegrationContextType, publishConfig } from '#plugins';
import { getOrCreateInviteLink, inviteUrl } from '#utils';

export default commandModule({
    type: CommandType.Slash,
    name: 'invite',
    description: 'Get your permanent invite link and see who joined with it.',
    plugins: [publishConfig({ defaultMemberPermissions: PermissionFlagsBits.UseApplicationCommands, contexts: [IntegrationContextType.GUILD], integrationTypes: ['Guild'] })],
    async execute(ctx, { deps }) {
        if (!ctx.inGuild || !ctx.guildId) return ctx.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        const prisma = deps.prisma;
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: ctx.guildId } });
        if (!settings?.enabled) return ctx.reply({ content: 'Invite tracking is not enabled in this server. An administrator can enable it with `/setup`.', flags: MessageFlags.Ephemeral });

        const link = await getOrCreateInviteLink(prisma, ctx.guildId, ctx.userId);
        const where = { guildId: ctx.guildId, inviterId: ctx.userId };
        const [total, recent] = await Promise.all([
            prisma.inviteJoin.count({ where }),
            prisma.inviteJoin.findMany({ where: { ...where, NOT: { memberId: { startsWith: 'deleted-' } } }, orderBy: { joinedAt: 'desc' }, take: 10 }),
        ]);
        const invited = recent.length ? `\nMost recent: ${recent.map(join => `<@${join.memberId}>`).join(', ')}` : '';
        return ctx.reply({
            content: `Your permanent invite link:\n${inviteUrl(link.code)}\n\nMembers invited: **${total}**${invited}`,
            allowedMentions: { parse: [] },
            flags: MessageFlags.Ephemeral,
        });
    },
});
