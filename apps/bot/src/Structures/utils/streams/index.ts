import { StreamPlatform } from "@prisma/client";
import { kickProvider, twitchProvider, youtubeProvider } from "./providers/index.js";

export interface LiveStreamInfo {
    streamId: string;
    platform: StreamPlatform;
    handle: string;
    displayName: string;
    title: string;
    category?: string;
    viewerCount?: number;
    url: string;
    thumbnailUrl?: string | undefined;
    startedAt?: Date;
}

export interface StreamProvider {
    platform: StreamPlatform;
    label: string;
    color: number;
    normalizeHandle(input: string): string;
    checkLive(handles: string[]): Promise<Map<string, LiveStreamInfo>>;
}

export const STREAM_PROVIDERS: Record<StreamPlatform, StreamProvider | undefined> = {
    TWITCH: twitchProvider,
    YOUTUBE: youtubeProvider,
    KICK: kickProvider,
}; 

export function getProvider(platform: StreamPlatform): StreamProvider | undefined {
    return STREAM_PROVIDERS[platform];
}
