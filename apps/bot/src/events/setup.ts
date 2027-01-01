import { eventModule, EventType, Service } from '@sern/handler';
import { Events } from 'discord.js';
import { handleSetupInteraction, handleCraftCollectInteraction, handleFarmInteraction, handleGameHubInteraction, handleWalletInteraction, handlePollInteraction, handleTtsSettingsInteraction, handleVerificationInteraction, handleVerificationPasswordChange, handleYoutubeUploadSetupMessage, YOUTUBE_SETUP_MESSAGE_MODAL_ID, handleTemporaryVoiceInteraction } from '#utils';

export default eventModule({
    name: Events.InteractionCreate,
    type: EventType.Discord,
    execute: interaction => {
        if ((interaction.isButton() || interaction.isUserSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('tempvoice:')) {
            return handleTemporaryVoiceInteraction(interaction, Service('prisma'));
        }
        if (interaction.isModalSubmit() && interaction.customId === 'verification-password-change-submit') {
            return handleVerificationPasswordChange(interaction, Service('prisma'));
        }
        if (interaction.isModalSubmit() && interaction.customId === YOUTUBE_SETUP_MESSAGE_MODAL_ID) {
            return handleYoutubeUploadSetupMessage(interaction, Service('prisma'));
        }
        if ((interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('tts-settings:')) {
            return handleTtsSettingsInteraction(interaction, Service('prisma'), Service('cooldowns'));
        }
        if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('verification:')) {
            return handleVerificationInteraction(interaction, Service('prisma'));
        }
        if (interaction.isButton() && interaction.customId.startsWith('farm-')) {
            return handleFarmInteraction(interaction, Service('prisma'));
        }
        if (interaction.isButton() && interaction.customId.startsWith('gamehub:')) {
            return handleGameHubInteraction(interaction, Service('prisma'), Service('cooldowns'));
        }
        if (interaction.isButton() && interaction.customId.startsWith('craft-collect:')) {
            return handleCraftCollectInteraction(interaction, Service('prisma'));
        }
        if (interaction.isButton() && interaction.customId.startsWith('wallet-')) {
            return handleWalletInteraction(interaction, Service('prisma'));
        }
        if ((interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) && interaction.customId.startsWith('poll-')) {
            return handlePollInteraction(interaction);
        }
        if (interaction.isButton() || interaction.isChannelSelectMenu() || interaction.isRoleSelectMenu() || interaction.isMentionableSelectMenu() || interaction.isStringSelectMenu() || interaction.isModalSubmit()) {
            return handleSetupInteraction(interaction, { prisma: Service('prisma'), sticky: Service('sticky') });
        }
    }
});
