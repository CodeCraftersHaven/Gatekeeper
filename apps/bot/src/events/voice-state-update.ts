import { eventModule, EventType } from '@sern/handler';
import { Events } from 'discord.js';
import { handleTtsVoiceStateUpdate, handleTemporaryVoiceStateUpdate, maintainTemporaryVoiceRoomMembership } from '#utils';
import { Service } from '@sern/handler';

export default eventModule({
    name: Events.VoiceStateUpdate,
    type: EventType.Discord,
    execute: async (oldState, newState) => {
        const prisma = Service('prisma');
        await Promise.all([
            handleTtsVoiceStateUpdate(oldState, newState),
            handleTemporaryVoiceStateUpdate(oldState, newState, prisma),
            maintainTemporaryVoiceRoomMembership(oldState, newState, prisma),
        ]);
    },
});
