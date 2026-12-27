import { IntegrationContextType, publishConfig } from '#plugins';
import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { connectTts, leaveTts, updateTtsSettings } from '#utils';

const ttsVoiceChoices = [
    { name: 'Default eSpeak voice (original sound)', value: 'default' },
    { name: 'British English', value: 'en-gb' },
    { name: 'Scottish English', value: 'en-sc' },
    { name: 'English feminine variant', value: 'en+f3' },
    { name: 'English masculine variant', value: 'en+m3' },
];

export default commandModule({
    type: CommandType.Slash,
    description: `Speak messages sent in your current voice channel's chat`,
    plugins: [
        publishConfig({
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
        },
        {
            name: 'settings',
            description: 'View or update this server’s speech voice, speed, and pitch',
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: 'voice',
                    description: 'Choose a voice style; speed and pitch are adjusted separately',
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    choices: ttsVoiceChoices,
                },
                {
                    name: 'speed',
                    description: 'Speaking speed in words per minute (80–450)',
                    type: ApplicationCommandOptionType.Integer,
                    required: false,
                    min_value: 80,
                    max_value: 450,
                },
                {
                    name: 'pitch',
                    description: 'Voice pitch (0–99)',
                    type: ApplicationCommandOptionType.Integer,
                    required: false,
                    min_value: 0,
                    max_value: 99,
                },
            ],
        }
    ],
    async execute({ interaction }, { deps }) {
        if (!interaction.inGuild() || !interaction.guild) {
            return interaction.reply({ content: 'This command can only be used in a server.', flags: MessageFlags.Ephemeral });
        }

        const subcommand = interaction.options.getSubcommand();
        if (subcommand === 'settings') {
            const voice = interaction.options.getString('voice')?.trim() ?? null;
            const speed = interaction.options.getInteger('speed');
            const pitch = interaction.options.getInteger('pitch');
            if (voice === '') {
                return interaction.reply({ content: 'Voice cannot be blank. Use `default` to use eSpeak NG’s default voice.', flags: MessageFlags.Ephemeral });
            }

            const changes = {
                ...(voice !== null ? { voice } : {}),
                ...(speed !== null ? { speed } : {}),
                ...(pitch !== null ? { pitch } : {}),
            };
            const changingSettings = Object.keys(changes).length > 0;
            if (changingSettings && !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
                return interaction.reply({ content: 'Manage Server permission is required to change TTS settings.', flags: MessageFlags.Ephemeral });
            }

            const settings = await deps.prisma.ttsSettings.upsert({
                where: { guildId: interaction.guild.id },
                update: changes,
                create: { guildId: interaction.guild.id, ...changes },
            });
            updateTtsSettings(interaction.guild.id, settings);
            return interaction.reply({
                content: [
                    changingSettings ? 'Saved this server’s TTS settings:' : 'This server’s TTS settings:',
                    `Voice: **${ttsVoiceChoices.find(choice => choice.value === settings.voice)?.name ?? settings.voice}**`,
                    `Speed: **${settings.speed} wpm**`,
                    `Pitch: **${settings.pitch} / 99**`,
                    'Voice changes accent or voice style; speed and pitch are separate settings.',
                    'The bot host needs eSpeak NG and FFmpeg; the Docker image includes both.',
                ].join('\n'),
                flags: MessageFlags.Ephemeral
            });
        }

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
            const settings = await deps.prisma.ttsSettings.upsert({
                where: { guildId: interaction.guild.id },
                update: {},
                create: { guildId: interaction.guild.id },
            });
            await connectTts(voiceChannel, settings);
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