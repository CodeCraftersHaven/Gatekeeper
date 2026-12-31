import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';
import { removeTemporaryVoiceRoom, syncInviteTracking } from '#utils';

export default eventModule({
    name: Events.ChannelDelete,
    type: EventType.Discord,
    execute: async channel => {
        if (channel.isDMBased()) return;
        const prisma = Service('prisma');
        await removeTemporaryVoiceRoom(channel, prisma);
        // Deleting a channel removes its invites, so move the permanent invite elsewhere.
        const invites = await prisma.inviteSettings.findUnique({ where: { guildId: channel.guild.id } });
        if (invites?.channelId === channel.id) await syncInviteTracking(channel.guild, prisma);
    },
});
