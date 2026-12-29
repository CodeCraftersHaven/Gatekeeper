import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { KokoroTTS } from 'kokoro-js';
import { env as transformersEnv } from '@huggingface/transformers';
import type { PrismaClient } from '@gatekeeper/database';
import { CooldownTypes } from './utils.js';
import type { Cooldowns } from './adapters/Cooldowns.js';
import {
    AudioPlayerStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    getVoiceConnection,
    joinVoiceChannel,
    StreamType,
    VoiceConnectionStatus,
    type AudioPlayer,
    type VoiceConnection,
} from '@discordjs/voice';
import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    ModalBuilder,
    SeparatorBuilder,
    StringSelectMenuBuilder,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type ModalSubmitInteraction,
    type Message,
    type StringSelectMenuInteraction,
    type VoiceChannel,
    type VoiceState,
    SeparatorSpacingSize,
} from 'discord.js';
import { env as GatekeeperEnv } from '@gatekeeper/config';

const owners = GatekeeperEnv.OWNER_IDS.split(',').map(id => id.trim()).filter(Boolean);
const MAX_SPOKEN_MESSAGE_LENGTH = 500;
const MAX_QUEUED_MESSAGES = 20;
const EMPTY_VOICE_CHANNEL_TIMEOUT_MS = 120_000;
const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const DEFAULT_SPEECH_SPEED = 175;
const customEmojiMarkupPattern = /<a?:([A-Za-z0-9_]{2,32}):\d+>/gu;
const linkPattern = /(?:https?:\/\/|www\.)[^\s<>]+|(?<![@\w])(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>]*)?/iu;
const emojiPattern = /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*)/gu;

type TtsVoiceId =
    | 'af_heart'
    | 'af_bella'
    | 'am_michael'
    | 'bf_emma'
    | 'bm_george'
    | 'af_nicole'
    | 'af_sarah'
    | 'am_fenrir'
    | 'bf_isabella'
    | 'bm_fable';

export const ttsVoiceChoices: { name: string; value: TtsVoiceId }[] = [
    { name: 'US English — Heart (warm feminine voice)', value: 'af_heart' },
    { name: 'US English — Bella (expressive feminine voice)', value: 'af_bella' },
    { name: 'US English — Michael (masculine voice)', value: 'am_michael' },
    { name: 'UK English — Emma (feminine voice)', value: 'bf_emma' },
    { name: 'UK English — George (masculine voice)', value: 'bm_george' },
    { name: 'US English — Nicole (feminine voice)', value: 'af_nicole' },
    { name: 'US English — Sarah (feminine voice)', value: 'af_sarah' },
    { name: 'US English — Fenrir (masculine voice)', value: 'am_fenrir' },
    { name: 'UK English — Isabella (feminine voice)', value: 'bf_isabella' },
    { name: 'UK English — Fable (masculine voice)', value: 'bm_fable' },
];

type TtsSession = {
    connection: VoiceConnection;
    player: AudioPlayer;
    queue: string[];
    processing: boolean;
    activeSpeech: { stop: () => void } | null;
    settings: TtsSpeechSettings;
    settingsPanelMessage: Message<true> | null;
    emptyChannelTimeout: NodeJS.Timeout | null;
};

export type TtsSpeechSettings = {
    voice: string;
    speed: number;
    pitch: number;
};

const sessions = new Map<string, TtsSession>();
let kokoroModel: Promise<KokoroTTS> | null = null;

transformersEnv.cacheDir = process.env.KOKORO_CACHE_DIR ?? join(process.cwd(), '.cache', 'kokoro');

const legacyVoiceMappings: ReadonlyArray<readonly [string, TtsVoiceId]> = [
    ['default', 'af_heart'],
    ['en-gb', 'bf_emma'],
    ['en-sc', 'bf_emma'],
    ['en+f3', 'af_bella'],
    ['en+m3', 'am_michael'],
];

export function normalizeTtsVoice(voice: string): TtsVoiceId {
    const supportedVoice = ttsVoiceChoices.find(choice => choice.value === voice)?.value;
    if (supportedVoice) return supportedVoice;
    const legacyVoice = legacyVoiceMappings.find(([legacyName]) => legacyName === voice)?.[1];
    if (legacyVoice) return legacyVoice;
    throw new Error(`The saved TTS voice "${voice}" is unsupported. Choose a voice again with /tts settings.`);
}

export function getTtsVoiceLabel(voice: string) {
    const voiceId = normalizeTtsVoice(voice);
    return ttsVoiceChoices.find(choice => choice.value === voiceId)?.name ?? voiceId;
}

export function getTtsChannelId(guildId: string) {
    const session = sessions.get(guildId);
    return session && !isConnectionDestroyed(session.connection)
        ? session.connection.joinConfig.channelId
        : null;
}

export async function startTtsSettingsCooldown(cooldowns: Cooldowns, guildId: string, userId: string) {
    const config = {
        cooldownType: CooldownTypes.perGuild,
        duration: [1, 'm'] as [number, 'm'],
        userId,
        guildId,
        actionId: 'tts_settings',
    };
    if (owners.includes(userId)) return { allowed: true as const, config };
    const result = await cooldowns.start(config);
    if (result === true) return { allowed: true as const, config };
    return {
        allowed: false as const,
        message: typeof result === 'string' ? result : result.reply,
    };
}

export function buildTtsSettingsPanel(guildId: string, settings: TtsSpeechSettings) {
    const voiceMenu = new StringSelectMenuBuilder()
        .setCustomId(`tts-settings:voice:${guildId}`)
        .setPlaceholder('Choose a voice')
        .addOptions(ttsVoiceChoices.map(choice => ({
            label: choice.name,
            value: choice.value,
            default: choice.value === normalizeTtsVoice(settings.voice),
        })));

    return new ContainerBuilder()
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('## Voice channel speech settings'))
        .addTextDisplayComponents(new TextDisplayBuilder().setContent('Anyone currently in this voice channel can change these settings. All changes share a 60-second server-wide cooldown.'))
        .addSeparatorComponents(new SeparatorBuilder())
        .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### Voice\nCurrent voice: **${getTtsVoiceLabel(settings.voice)}**`))
        .addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(voiceMenu))
        .addSeparatorComponents(new SeparatorBuilder())
        .addSectionComponents(section => section
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### Speed\nCurrent setting: **${settings.speed}** (175 is normal)`))
            .setButtonAccessory(new ButtonBuilder()
                .setCustomId(`tts-settings:speed:${guildId}`)
                .setLabel('Change speed')
                .setStyle(ButtonStyle.Secondary)))
        .addSeparatorComponents(new SeparatorBuilder())
        .addSectionComponents(section => section
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(`### Pitch\nCurrent setting: **${settings.pitch} / 99**`))
            .setButtonAccessory(new ButtonBuilder()
                .setCustomId(`tts-settings:pitch:${guildId}`)
                .setLabel('Change pitch')
                .setStyle(ButtonStyle.Secondary)))
        .addSeparatorComponents(new SeparatorBuilder().setSpacing(SeparatorSpacingSize.Large))
        .addSectionComponents(section => section
            .addTextDisplayComponents(new TextDisplayBuilder().setContent('### Disconnect\nStop speaking and leave this voice channel.'))
            .setButtonAccessory(new ButtonBuilder()
                .setCustomId(`tts-settings:leave:${guildId}`)
                .setLabel('Disconnect bot')
                .setStyle(ButtonStyle.Danger)));
}

function buildTtsSettingModal(kind: 'speed' | 'pitch', guildId: string, currentValue: number) {
    const isSpeed = kind === 'speed';
    const input = new TextInputBuilder()
        .setCustomId('value')
        .setLabel(isSpeed ? 'Speed (80–450; 175 is normal)' : 'Pitch (0–99)')
        .setStyle(TextInputStyle.Short)
        .setMinLength(1)
        .setMaxLength(3)
        .setValue(String(currentValue))
        .setRequired(true);

    return new ModalBuilder()
        .setCustomId(`tts-settings:modal:${kind}:${guildId}`)
        .setTitle(isSpeed ? 'Change speech speed' : 'Change speech pitch')
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

async function validateTtsSettingsControl(
    interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction,
    prisma: PrismaClient,
) {
    if (!interaction.inGuild() || interaction.guildId !== interaction.customId.split(':').at(-1)) {
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: 'This settings panel is not valid for this server.', flags: MessageFlags.Ephemeral });
        }
        return null;
    }

    const guild = interaction.guild;
    if (!guild) {
        await interaction.reply({ content: 'This settings panel is only available in a server.', flags: MessageFlags.Ephemeral });
        return null;
    }
    const member = await guild.members.fetch(interaction.user.id);
    const channelId = getTtsChannelId(guild.id);
    if (!channelId || channelId !== interaction.channelId || member.voice.channelId !== channelId) {
        await interaction.reply({ content: 'You must be connected to the voice channel where TTS is currently active to change these settings.', flags: MessageFlags.Ephemeral });
        return null;
    }

    const settings = await prisma.ttsSettings.findUnique({ where: { guildId: guild.id } });
    if (!settings) {
        await interaction.reply({ content: 'TTS settings are unavailable. Use `/tts join` to start a new session.', flags: MessageFlags.Ephemeral });
        return null;
    }
    return { guild, settings };
}

async function saveTtsControlChange(
    interaction: StringSelectMenuInteraction | ModalSubmitInteraction,
    prisma: PrismaClient,
    cooldowns: Cooldowns,
    change: { voice: string } | { speed: number } | { pitch: number },
) {
    const valid = await validateTtsSettingsControl(interaction, prisma);
    if (!valid) return;

    const cooldown = await startTtsSettingsCooldown(cooldowns, valid.guild.id, interaction.user.id);
    if (!cooldown.allowed) {
        await interaction.reply({ content: cooldown.message, flags: MessageFlags.Ephemeral });
        return;
    }

    let settings;
    try {
        settings = await prisma.ttsSettings.update({
            where: { guildId: valid.guild.id },
            data: change,
        });
    } catch (error) {
        await cooldowns.cancelCooldown(cooldown.config);
        throw error;
    }

    updateTtsSettings(valid.guild.id, settings);
    const components = [buildTtsSettingsPanel(valid.guild.id, settings)];
    if (interaction.isStringSelectMenu()) {
        await interaction.update({
            components,
            flags: MessageFlags.IsComponentsV2,
        });
    } else if (interaction.isFromMessage()) {
        await interaction.message.edit({ components });
        await interaction.reply({ content: 'TTS settings updated.', flags: MessageFlags.Ephemeral });
    } else {
        await interaction.reply({ content: 'TTS settings were saved, but the settings panel could not be updated.', flags: MessageFlags.Ephemeral });
    }
}

export async function handleTtsSettingsInteraction(
    interaction: ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction,
    prisma: PrismaClient,
    cooldowns: Cooldowns,
) {
    const [, action, target, panelGuildId] = interaction.customId.split(':');
    const kind = action === 'modal' ? target : action;
    const guildId = panelGuildId ?? target;
    if (interaction.isButton() && (kind === 'speed' || kind === 'pitch')) {
        const valid = await validateTtsSettingsControl(interaction, prisma);
        if (!valid) return;
        await interaction.showModal(buildTtsSettingModal(kind, guildId, kind === 'speed' ? valid.settings.speed : valid.settings.pitch));
        return;
    }

    if (interaction.isButton() && kind === 'leave') {
        const valid = await validateTtsSettingsControl(interaction, prisma);
        if (!valid) return;
        const channelId = getTtsChannelId(valid.guild.id);
        const left = channelId ? leaveTts(valid.guild.id, channelId) : false;
        await interaction.reply({
            content: left ? 'TTS has left the voice channel.' : 'TTS is no longer active in this voice channel.',
            flags: MessageFlags.Ephemeral,
        });
        return;
    }

    if (interaction.isStringSelectMenu() && action === 'voice') {
        const voice = interaction.values[0];
        if (!ttsVoiceChoices.some(choice => choice.value === voice)) {
            await interaction.reply({ content: 'Choose one of the listed voices.', flags: MessageFlags.Ephemeral });
            return;
        }
        await saveTtsControlChange(interaction, prisma, cooldowns, { voice });
        return;
    }

    if (interaction.isModalSubmit() && action === 'modal' && (kind === 'speed' || kind === 'pitch')) {
        const input = interaction.fields.getTextInputValue('value').trim();
        const value = Number(input);
        const min = kind === 'speed' ? 80 : 0;
        const max = kind === 'speed' ? 450 : 99;
        if (!/^\d+$/u.test(input) || !Number.isInteger(value) || value < min || value > max) {
            await interaction.reply({
                content: kind === 'speed' ? 'Enter a whole number from 80 to 450.' : 'Enter a whole number from 0 to 99.',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }
        await saveTtsControlChange(interaction, prisma, cooldowns, kind === 'speed' ? { speed: value } : { pitch: value });
    }
}

function getKokoroModel() {
    if (!kokoroModel) {
        console.info(`[TTS] Loading local Kokoro model ${KOKORO_MODEL_ID}.`);
        kokoroModel = KokoroTTS.from_pretrained(KOKORO_MODEL_ID, { dtype: 'q8', device: 'cpu' })
            .catch(error => {
                kokoroModel = null;
                throw new Error('Could not load the local Kokoro model. Check network access or the configured model cache.', { cause: error });
            });
    }
    return kokoroModel;
}

export function removeEmojiFromName(name: string) {
    return name
        .replace(emojiPattern, '')
        .replace(/[\u200D\uFE0E\uFE0F]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim() || 'Someone';
}

function isConnectionDestroyed(connection: VoiceConnection) {
    return connection.state.status === VoiceConnectionStatus.Destroyed;
}

function deleteTtsSettingsPanel(session: TtsSession) {
    const message = session.settingsPanelMessage;
    session.settingsPanelMessage = null;
    if (!message) return;
    void message.delete().catch(error => {
        console.error(`[TTS] Could not delete the settings panel in guild ${session.connection.joinConfig.guildId}:`, error);
    });
}

function stopTtsSession(session: TtsSession) {
    if (session.emptyChannelTimeout) clearTimeout(session.emptyChannelTimeout);
    session.emptyChannelTimeout = null;
    session.queue.length = 0;
    session.activeSpeech?.stop();
    session.player.stop(true);
    deleteTtsSettingsPanel(session);
}

function countHumanVoiceMembers(state: VoiceState, channelId: string) {
    return state.guild.voiceStates.cache.filter(voiceState =>
        voiceState.channelId === channelId && !voiceState.member?.user.bot
    ).size;
}

function clearEmptyChannelTimeout(session: TtsSession) {
    if (session.emptyChannelTimeout) clearTimeout(session.emptyChannelTimeout);
    session.emptyChannelTimeout = null;
}

export function handleTtsVoiceStateUpdate(oldState: VoiceState, newState: VoiceState) {
    const guildId = newState.guild.id;
    const session = sessions.get(guildId);
    if (!session) return;

    const channelId = session.connection.joinConfig.channelId;
    if (!channelId) return;
    const botUserId = newState.client.user?.id;
    if (botUserId && newState.id === botUserId) {
        if (oldState.channelId === channelId && newState.channelId !== channelId) {
            leaveTts(guildId, channelId);
        }
        return;
    }

    if (newState.channelId === channelId) {
        clearEmptyChannelTimeout(session);
        return;
    }
    if (oldState.channelId !== channelId) return;

    if (countHumanVoiceMembers(newState, channelId) > 0) {
        clearEmptyChannelTimeout(session);
        return;
    }
    if (session.emptyChannelTimeout) return;

    session.emptyChannelTimeout = setTimeout(() => {
        session.emptyChannelTimeout = null;
        if (
            sessions.get(guildId) === session &&
            session.connection.joinConfig.channelId === channelId &&
            countHumanVoiceMembers(newState, channelId) === 0
        ) {
            leaveTts(guildId, channelId);
        }
    }, EMPTY_VOICE_CHANNEL_TIMEOUT_MS);
}

function waitForSuccessfulExit(process: ChildProcess, name: string) {
    let stderr = '';
    process.stderr?.setEncoding('utf8');
    process.stderr?.on('data', (chunk: string) => {
        stderr = `${stderr}${chunk}`.slice(-2000);
    });

    return new Promise<void>((resolve, reject) => {
        process.once('error', reject);
        process.once('close', (code, signal) => {
            if (code === 0) {
                resolve();
                return;
            }
            reject(new Error(`${name} exited with ${code ?? signal ?? 'an unknown status'}${stderr.trim() ? `: ${stderr.trim()}` : ''}`));
        });
    });
}

async function createSpeech(text: string, settings: TtsSpeechSettings) {
    const model = await getKokoroModel();
    const audio = await model.generate(text, {
        voice: normalizeTtsVoice(settings.voice),
        speed: settings.speed / DEFAULT_SPEECH_SPEED,
    });

    const pitchRatio = 2 ** ((settings.pitch - 50) / 50);
    const ffmpegArgs = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0'];
    if (settings.pitch !== 50) {
        ffmpegArgs.push(
            '-af',
            `asetrate=${audio.sampling_rate}*${pitchRatio},aresample=${audio.sampling_rate},atempo=${1 / pitchRatio}`
        );
    }
    ffmpegArgs.push('-ac', '2', '-ar', '48000', '-c:a', 'libopus', '-f', 'ogg', 'pipe:1');

    const converter = spawn('ffmpeg', [
        ...ffmpegArgs,
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    converter.stdin.end(Buffer.from(audio.toWav()));

    return {
        resource: createAudioResource(converter.stdout, { inputType: StreamType.OggOpus }),
        completion: waitForSuccessfulExit(converter, 'FFmpeg'),
        stop() {
            converter.kill();
        },
    };
}

export async function connectTts(channel: VoiceChannel, settings: TtsSpeechSettings) {
    const existing = getVoiceConnection(channel.guild.id);
    if (existing) {
        if (existing.joinConfig.channelId !== channel.id) {
            throw new Error('I am already connected to another voice channel in this server. Ask someone in that channel to use /tts leave first.');
        }
        if (!sessions.has(channel.guild.id)) {
            throw new Error('I am connected without an active speech session. Use /tts leave, then /tts join to restart it.');
        }
        sessions.get(channel.guild.id)!.settings = settings;
        await entersState(existing, VoiceConnectionStatus.Ready, 20_000);
        return;
    }

    const connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: channel.guild.id,
        adapterCreator: channel.guild.voiceAdapterCreator,
        selfDeaf: true,
        selfMute: false,
    });
    const player = createAudioPlayer();
    const session: TtsSession = {
        connection,
        player,
        queue: [],
        processing: false,
        activeSpeech: null,
        settings,
        settingsPanelMessage: null,
        emptyChannelTimeout: null,
    };
    sessions.set(channel.guild.id, session);
    connection.subscribe(player);
    player.on('error', error => console.error(`[TTS] Audio player error in guild ${channel.guild.id}:`, error));
    connection.on('stateChange', (_, state) => {
        if (state.status !== VoiceConnectionStatus.Destroyed) return;
        if (sessions.get(channel.guild.id) === session) sessions.delete(channel.guild.id);
        stopTtsSession(session);
    });

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (error) {
        sessions.delete(channel.guild.id);
        stopTtsSession(session);
        connection.destroy();
        throw new Error('I could not connect to that voice channel. Check my Connect and Speak permissions.', { cause: error });
    }
}

export function setTtsSettingsPanelMessage(guildId: string, message: Message<true>) {
    const session = sessions.get(guildId);
    if (!session || isConnectionDestroyed(session.connection)) {
        void message.delete().catch(error => {
            console.error(`[TTS] Could not delete an inactive settings panel in guild ${guildId}:`, error);
        });
        return false;
    }

    if (session.settingsPanelMessage && session.settingsPanelMessage.id !== message.id) {
        deleteTtsSettingsPanel(session);
    }
    session.settingsPanelMessage = message;
    return true;
}

export function updateTtsSettings(guildId: string, settings: TtsSpeechSettings) {
    const session = sessions.get(guildId);
    if (session) session.settings = settings;
}

export function leaveTts(guildId: string, channelId: string) {
    const session = sessions.get(guildId);
    const connection = session?.connection ?? getVoiceConnection(guildId);
    if (!connection || connection.joinConfig.channelId !== channelId) return false;
    sessions.delete(guildId);
    if (session) stopTtsSession(session);
    connection.destroy();
    return true;
}

export function announceVoiceMessage(guildId: string, channelId: string, displayName: string, content: string) {
    const session = sessions.get(guildId);
    if (!session || session.connection.joinConfig.channelId !== channelId) return;

    const speaker = removeEmojiFromName(displayName);
    const containsLink = linkPattern.test(content);
    const message = containsLink
        ? `${speaker} sent a link`
        : content.replace(customEmojiMarkupPattern, '$1').replace(/\s+/gu, ' ').trim();
    if (!message) return;
    if (session.queue.length >= MAX_QUEUED_MESSAGES) {
        console.warn(`[TTS] Dropping a voice-chat message because the queue is full in guild ${guildId}.`);
        return;
    }

    const clippedMessage = message.length > MAX_SPOKEN_MESSAGE_LENGTH
        ? `${message.slice(0, MAX_SPOKEN_MESSAGE_LENGTH)}. Message truncated.`
        : message;
    session.queue.push(containsLink ? clippedMessage : `${speaker} said: ${clippedMessage}`);
    void processQueue(guildId, session);
}

async function processQueue(guildId: string, session: TtsSession) {
    if (session.processing) return;
    session.processing = true;

    try {
        while (session.queue.length && !isConnectionDestroyed(session.connection)) {
            const text = session.queue.shift()!;
            let speech: Awaited<ReturnType<typeof createSpeech>>;
            try {
                speech = await createSpeech(text, session.settings);
            } catch (error) {
                console.error(`[TTS] Could not synthesize speech in guild ${guildId}:`, error);
                continue;
            }
            if (sessions.get(guildId) !== session || isConnectionDestroyed(session.connection)) {
                speech.stop();
                break;
            }
            session.activeSpeech = speech;
            try {
                session.player.play(speech.resource);
                await Promise.all([
                    speech.completion,
                    entersState(session.player, AudioPlayerStatus.Idle, 90_000),
                ]);
            } catch (error) {
                speech.stop();
                session.player.stop(true);
                if (sessions.get(guildId) === session) {
                    console.error(`[TTS] Could not speak a voice-chat message in guild ${guildId}:`, error);
                }
            } finally {
                if (session.activeSpeech === speech) session.activeSpeech = null;
            }
        }
    } finally {
        session.processing = false;
        if (session.queue.length && !isConnectionDestroyed(session.connection)) {
            void processQueue(guildId, session);
        }
    }
}