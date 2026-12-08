import { EventType, eventModule, Service } from '@sern/handler';
import { Events } from 'discord.js';
import { channelUpdater } from '#utils';

export default eventModule({
    type: EventType.Discord,
    name: Events.GuildMemberUpdate,
    async execute(oldMember, newMember) {
        if (oldMember.partial) await oldMember.fetch();
        if (newMember.partial) await newMember.fetch();
        const prisma = Service('prisma');
        if (newMember.nickname !== oldMember.nickname) {
            await prisma.moneyUser.updateMany({
                where: { id: oldMember.id || newMember.id },
                data: { nickname: newMember.nickname }
            });
        }
        const rolesChanged = oldMember.roles.cache.size !== newMember.roles.cache.size
            || [...oldMember.roles.cache.keys()].some(roleId => !newMember.roles.cache.has(roleId));
        if (rolesChanged) {
            const stats = await prisma.serverStats.findUnique({ where: { gID: newMember.guild.id } });
            if (stats?.allCountChan && stats.userCountChan && stats.botCountChan) await channelUpdater(newMember.guild);
        }
    }
});