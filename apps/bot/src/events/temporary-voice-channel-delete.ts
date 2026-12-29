import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';
import { removeTemporaryVoiceRoom } from '#utils';

export default eventModule({
    name: Events.ChannelDelete,
    type: EventType.Discord,
    execute: channel => channel.isDMBased() ? undefined : removeTemporaryVoiceRoom(channel, Service('prisma')),
});
