import { IntegrationContextType, publishConfig } from '#plugins';
import { commandModule, CommandType } from '@sern/handler';
import { ApplicationCommandOptionType, ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { buildTtsSettingsPanel, connectTts, getTtsVoiceLabel, hasPremiumAccess, leaveTts, normalizeTtsVoice, setTtsSettingsPanelMessage, startTtsSettingsCooldown, ttsVoiceChoices, updateTtsSettings } from '#utils';

export default commandModule({
    type: CommandType.Slash,
    description: `Speak messages sent in your current voice channel's chat`,
    plugins: [
        publishConfig({
            defaultMemberPermissions: PermissionFlagsBits.Connect | PermissionFlagsBits.Speak | PermissionFlagsBits.SendMessages,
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
                    description: 'Choose a natural-sounding US or UK English voice',
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    choices: ttsVoiceChoices,
                },
                {
                    name: 'speed',
                    description: 'Speaking pace (80–450; 175 is normal)',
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
        if (
            subcommand !== 'leave' &&
            !(await hasPremiumAccess(deps.prisma, interaction.user.id, interaction.guild.id))
        ) {
            return interaction.reply({
                content: 'TTS is a premium feature. Use `/premium subscribe` to get access.',
                flags: MessageFlags.Ephemeral
            });
        }

        if (subcommand === 'settings') {
            const voice = interaction.options.getString('voice')?.trim() ?? null;
            const speed = interaction.options.getInteger('speed');
            const pitch = interaction.options.getInteger('pitch');
            if (voice === '') {
                return interaction.reply({ content: 'Choose one of the listed voices.', flags: MessageFlags.Ephemeral });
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

            const cooldown = changingSettings
                ? await startTtsSettingsCooldown(deps.cooldowns, interaction.guild.id, interaction.user.id)
                : null;
            if (cooldown && !cooldown.allowed) {
                return interaction.reply({ content: cooldown.message, flags: MessageFlags.Ephemeral });
            }
            try {
                let settings = await deps.prisma.ttsSettings.upsert({
                    where: { guildId: interaction.guild.id },
                    update: changes,
                    create: { guildId: interaction.guild.id, ...changes },
                });
                const voiceId = normalizeTtsVoice(settings.voice);
                if (settings.voice !== voiceId) {
                    settings = await deps.prisma.ttsSettings.update({
                        where: { guildId: interaction.guild.id },
                        data: { voice: voiceId },
                    });
                }
                updateTtsSettings(interaction.guild.id, settings);
                return interaction.reply({
                    content: [
                        changingSettings ? 'Saved this server’s TTS settings:' : 'This server’s TTS settings:',
                        `Voice: **${getTtsVoiceLabel(settings.voice)}**`,
                        `Speed setting: **${settings.speed}** (175 is normal)`,
                        `Pitch: **${settings.pitch} / 99**`,
                        'TTS generates speech locally; its model downloads on first use. Message text is not sent to a TTS service.',
                    ].join('\n'),
                    flags: MessageFlags.Ephemeral
                });
            } catch (error) {
                if (cooldown?.allowed) await deps.cooldowns.cancelCooldown(cooldown.config);
                throw error;
            }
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
        if (!permissions?.has([PermissionFlagsBits.Connect, PermissionFlagsBits.Speak, PermissionFlagsBits.SendMessages])) {
            return interaction.reply({
                content: 'I need Connect, Speak, and Send Messages permissions in your voice channel to join and post the settings panel.',
                flags: MessageFlags.Ephemeral
            });
        }

        try {
            let settings = await deps.prisma.ttsSettings.upsert({
                where: { guildId: interaction.guild.id },
                update: {},
                create: { guildId: interaction.guild.id },
            });
            const voiceId = normalizeTtsVoice(settings.voice);
            if (settings.voice !== voiceId) {
                settings = await deps.prisma.ttsSettings.update({
                    where: { guildId: interaction.guild.id },
                    data: { voice: voiceId },
                });
            }
            await connectTts(voiceChannel, settings);
            try {
                const panelMessage = await voiceChannel.send({
                    components: [buildTtsSettingsPanel(interaction.guild.id, settings)],
                    flags: MessageFlags.IsComponentsV2,
                });
                if (!setTtsSettingsPanelMessage(interaction.guild.id, panelMessage)) {
                    return interaction.reply({
                        content: 'I left the voice channel before the settings panel could be attached.',
                        flags: MessageFlags.Ephemeral,
                    });
                }
            } catch (error) {
                console.error(`[TTS] Could not post the settings panel in guild ${interaction.guild.id}:`, error);
                return interaction.reply({
                    content: `Joined **${voiceChannel.name}**, but I could not post the settings panel. Check my Send Messages permission in the voice channel.`,
                    flags: MessageFlags.Ephemeral,
                });
            }
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unable to join that voice channel.';
            return interaction.reply({ content: errorMessage, flags: MessageFlags.Ephemeral });
        }

        return interaction.reply({
            content: `Joined **${voiceChannel.name}**. Messages sent in that voice channel's chat will be spoken aloud, and the settings panel is available there.`,
            flags: MessageFlags.Ephemeral
        });
    },
});