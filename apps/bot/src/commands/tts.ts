import { IntegrationContextType, publishConfig } from '#plugins';
import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { connectTts, leaveTts } from '#utils';

export default commandModule({
    type: CommandType.Slash,
    description: `Speak messages sent in your current voice channel's chat`,
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.Connect | PermissionFlagsBits.Speak,
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ['Guild'],
        })
    ],
    options: [
        {
            name: 'join',
            description: 'Join a voice channel',
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: 'leave',
            description: 'Leave the voice channel',
            type: ApplicationCommandOptionType.Subcommand,
        }
    ],
    async execute({ interaction }) {
        if (!interaction.inGuild() || !interaction.guild) {
            return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        }

        const subcommand = interaction.options.getSubcommand();

        const member = await interaction.guild.members.fetch(interaction.user.id);
        const voiceChannel = member.voice.channel;
        if (!voiceChannel || voiceChannel.type !== ChannelType.GuildVoice) {
            return interaction.reply({ content: 'Join a voice channel in this server first.', flags: MessageFlags.Ephemeral });
        }

        if (subcommand === 'leave') {
            const left = leaveTts(interaction.guild.id, voiceChannel.id);
            return interaction.reply({
                content: left ? `Left **${voiceChannel.name}**.` : 'I am not connected to your current voice channel.',
                flags: MessageFlags.Ephemeral
            });
        }

        const botMember = interaction.guild.members.me ?? await interaction.guild.members.fetchMe();
        const permissions = voiceChannel.permissionsFor(botMember);
        if (!permissions?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
            return interaction.reply({
                content: 'I need the Connect and Speak permissions in your voice channel.',
                flags: MessageFlags.Ephemeral
            });
        }

        try {
            await connectTts(voiceChannel);
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unable to join that voice channel.';
            return interaction.reply({ content: errorMessage, flags: MessageFlags.Ephemeral });
        }

        return interaction.reply({
            content: `Joined **${voiceChannel.name}**. Messages sent in that voice channel's chat will be spoken aloud.`,
            flags: MessageFlags.Ephemeral
        });
    },
});