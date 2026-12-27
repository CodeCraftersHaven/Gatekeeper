import { spawn, type ChildProcess } from 'node:child_process';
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
const emojiPattern = /(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*)/gu;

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

export function removeEmojiFromName(name: string) {
    return name
        .replace(emojiPattern, '')
        .replace(/[\u200D\uFE0E\uFE0F]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim() || 'Someone';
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

function createSpeech(text: string, settings: TtsSpeechSettings) {
    const speakerArgs = ['--stdout', '-s', String(settings.speed), '-p', String(settings.pitch)];
    if (settings.voice !== 'default') speakerArgs.push('-v', settings.voice);
    const speaker = spawn('espeak-ng', speakerArgs, { stdio: ['pipe', 'pipe', 'pipe'] });
    const converter = spawn('ffmpeg', [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
        '-ac', '2', '-ar', '48000', '-c:a', 'libopus', '-f', 'ogg', 'pipe:1'
    ], { stdio: ['pipe', 'pipe', 'pipe'] });

    speaker.stdin.end(text);
    speaker.stdout.pipe(converter.stdin);

    return {
        resource: createAudioResource(converter.stdout, { inputType: StreamType.OggOpus }),
        completion: Promise.all([
            waitForSuccessfulExit(speaker, 'eSpeak NG'),
            waitForSuccessfulExit(converter, 'FFmpeg'),
        ]),
        stop() {
            speaker.kill();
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
        while (session.queue.length && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
            const text = session.queue.shift()!;
            let speech: ReturnType<typeof createSpeech>;
            try {
                speech = createSpeech(text, session.settings);
            } catch (error) {
                console.error(`[TTS] Could not start speech in guild ${guildId}:`, error);
                continue;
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
        if (session.queue.length && session.connection.state.status !== VoiceConnectionStatus.Destroyed) {
            void processQueue(guildId, session);
        }
    }
}