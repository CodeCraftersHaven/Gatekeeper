import { eventModule, EventType } from '@sern/handler';
import { Events } from 'discord.js';
import { leaveTts } from '#utils';

export default eventModule({
    name: Events.VoiceStateUpdate,
    type: EventType.Discord,
    execute: (oldState, newState) => {
        const botUserId = newState.client.user?.id;
        if (
            !botUserId ||
            newState.id !== botUserId ||
            !oldState.channelId ||
            oldState.channelId === newState.channelId
        ) return;

        leaveTts(newState.guild.id, oldState.channelId);
    },
});
