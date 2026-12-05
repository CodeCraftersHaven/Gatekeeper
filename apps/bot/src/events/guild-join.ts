import { eventModule, EventType, Service } from '@sern/handler';
import { Events, TextChannel } from 'discord.js';

export default eventModule({
    type: EventType.Discord,
    name: Events.GuildCreate,
    async execute(guild) {
        const p = Service('prisma');
        const client = Service('@sern/client');

        const channel = await client.channels.fetch('1578191496031641630') as TextChannel;
        if (channel?.isTextBased()) {
            await channel.send({
                embeds: [
                    {
                        title: 'Guild Joined',
                        description: `The guild **${guild.name}** has added the bot to their server.`,
                        color: 0xff0000
                    }
                ]
            });
        }

        let guildData = await p.guild.findFirst({
            where: { gID: guild.id }
        });

        if (!guildData) {
            const members = await guild.members.fetch();
            const counts = {
                a: members.size,
                b: members.filter(m => m.user.bot).size,
                u: members.filter(m => !m.user.bot).size
            };
            guildData = await p.guild.create({
                data: {
                    gID: guild.id,
                    gName: guild.name,
                    botCount: counts.b,
                    allCount: counts.a,
                    userCount: counts.u,
                    welcomeC: guild.systemChannelId ?? ''
                }
            });
        }
    }
});