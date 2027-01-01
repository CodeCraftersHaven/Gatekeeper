import { env } from '#utils';
import { EventType, Service, eventModule } from '@sern/handler';
import { Events, TextChannel } from 'discord.js';

export default eventModule({
    type: EventType.Discord,
    name: Events.GuildDelete,
    execute: async (guild) => {
        const client = Service('@sern/client');
        const prisma = Service('prisma');
        await prisma.youtubeUploadSubscription.deleteMany({ where: { guildId: guild.id } });
        await prisma.liveStatusMessage.deleteMany({ where: { guildId: guild.id } });

        const channel = await client.channels.fetch('1578191496031641630') as TextChannel;
        if (channel?.isTextBased()) {
            await channel.send({
                embeds: [
                    {
                        title: 'Guild Left',
                        description: `The guild **${guild.name}** has removed the bot from their server.`,
                        color: 0xff0000
                    }
                ]
            });
        }
    }
})