import { getOrCreateInviteLink, inviteUrl } from '#utils';
import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';

export default eventModule({
    type: EventType.Discord,
    name: Events.InviteCreate,
    async execute(invite) {
        const { client, guild: inviteGuild, inviterId, channelId } = invite;
        if (!inviteGuild || inviterId === client.user.id) return;
        const prisma = Service('prisma');
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: inviteGuild.id } });
        if (!settings?.enabled) return;

        try {
            await invite.delete('Invite tracking only allows the permanent server invite.');
        } catch (error) {
            console.error(`Failed to delete invite ${invite.code} in ${inviteGuild.id}`, error);
            return;
        }
        if (!inviterId) return;

        const guild = await client.guilds.fetch(inviteGuild.id);
        const member = await guild.members.fetch(inviterId).catch(() => null);
        if (!member || member.user.bot) return;
        const link = await getOrCreateInviteLink(prisma, guild.id, member.id);
        const message = {
            content: `${member}, invites created here are removed. Please share your permanent link instead:\n${inviteUrl(link.code)}`,
            allowedMentions: { users: [member.id] },
        };

        const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
        if (channel?.isTextBased() && !channel.isThread()) {
            if (await channel.send(message).catch(() => null)) return;
        }
        await member.send(message).catch(() => undefined);
    },
});