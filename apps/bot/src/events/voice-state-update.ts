import { eventModule, EventType } from '@sern/handler';
import { Events } from 'discord.js';
import { handleTtsVoiceStateUpdate } from '#utils';

export default eventModule({
    name: Events.VoiceStateUpdate,
    type: EventType.Discord,
    execute: handleTtsVoiceStateUpdate,
});
