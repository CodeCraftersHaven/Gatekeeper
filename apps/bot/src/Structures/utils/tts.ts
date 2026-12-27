import { spawn, type ChildProcess } from 'node:child_process';
import { join } from 'node:path';
import { KokoroTTS } from 'kokoro-js';
import { env as transformersEnv } from '@huggingface/transformers';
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
import type { VoiceChannel } from 'discord.js';

const MAX_SPOKEN_MESSAGE_LENGTH = 500;
const MAX_QUEUED_MESSAGES = 20;
const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const DEFAULT_SPEECH_SPEED = 175;
const emojiPattern = /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*)/gu;

type TtsVoiceId = 'af_heart' | 'af_bella' | 'am_michael' | 'bf_emma' | 'bm_george';

export const ttsVoiceChoices: { name: string; value: TtsVoiceId }[] = [
    { name: 'US English — Heart (warm feminine voice)', value: 'af_heart' },
    { name: 'US English — Bella (expressive feminine voice)', value: 'af_bella' },
    { name: 'US English — Michael (masculine voice)', value: 'am_michael' },
    { name: 'UK English — Emma (feminine voice)', value: 'bf_emma' },
    { name: 'UK English — George (masculine voice)', value: 'bm_george' },
];

type TtsSession = {
    connection: VoiceConnection;
    player: AudioPlayer;
    queue: string[];
    processing: boolean;
    activeSpeech: { stop: () => void } | null;
    settings: TtsSpeechSettings;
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
    const session: TtsSession = { connection, player, queue: [], processing: false, activeSpeech: null, settings };
    sessions.set(channel.guild.id, session);
    connection.subscribe(player);
    player.on('error', error => console.error(`[TTS] Audio player error in guild ${channel.guild.id}:`, error));
    connection.on('stateChange', (_, state) => {
        if (state.status !== VoiceConnectionStatus.Destroyed || sessions.get(channel.guild.id) !== session) return;
        sessions.delete(channel.guild.id);
        session.queue.length = 0;
        session.activeSpeech?.stop();
        session.player.stop(true);
    });

    try {
        await entersState(connection, VoiceConnectionStatus.Ready, 20_000);
    } catch (error) {
        sessions.delete(channel.guild.id);
        player.stop(true);
        connection.destroy();
        throw new Error('I could not connect to that voice channel. Check my Connect and Speak permissions.', { cause: error });
    }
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
    if (session) {
        session.queue.length = 0;
        session.activeSpeech?.stop();
        session.player.stop(true);
    }
    connection.destroy();
    return true;
}

export function announceVoiceMessage(guildId: string, channelId: string, displayName: string, content: string) {
    const session = sessions.get(guildId);
    if (!session || session.connection.joinConfig.channelId !== channelId) return;

    const message = content.replace(/\s+/gu, ' ').trim();
    if (!message) return;
    if (session.queue.length >= MAX_QUEUED_MESSAGES) {
        console.warn(`[TTS] Dropping a voice-chat message because the queue is full in guild ${guildId}.`);
        return;
    }

    const clippedMessage = message.length > MAX_SPOKEN_MESSAGE_LENGTH
        ? `${message.slice(0, MAX_SPOKEN_MESSAGE_LENGTH)}. Message truncated.`
        : message;
    session.queue.push(`${removeEmojiFromName(displayName)} said: ${clippedMessage}`);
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