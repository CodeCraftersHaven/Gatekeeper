import { syncInviteTracking } from '#utils';
import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';

export default eventModule({
    type: EventType.Discord,
    name: Events.InviteDelete,
    async execute(invite) {
        const prisma = Service('prisma');
        if (!invite.guild) return;
        const settings = await prisma.inviteSettings.findUnique({ where: { guildId: invite.guild.id } });
        if (!settings?.enabled || settings.inviteCode !== invite.code) return;
        const guild = await invite.client.guilds.fetch(invite.guild.id);
        await syncInviteTracking(guild, prisma).catch(error => console.error(`Failed to restore the permanent invite for ${guild.id}`, error));
    },
});
