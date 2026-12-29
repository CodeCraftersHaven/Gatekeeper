import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';
import { handleTemporaryVoiceChannelUpdate } from '#utils';

export default eventModule({
    name: Events.ChannelUpdate,
    type: EventType.Discord,
    execute: (_oldChannel, newChannel) => newChannel.isDMBased()
        ? undefined
        : handleTemporaryVoiceChannelUpdate(newChannel, newChannel.client, Service('prisma')),
});
