import { StreamPlatform } from "@prisma/client";
import type { LiveStreamInfo, StreamProvider } from "../index.js";
import { fetchLiveStreams, normalizeTwitchLogin } from "../helpers/index.js";

export const twitchProvider: StreamProvider = {
    platform: StreamPlatform.TWITCH,
    label: "Twitch",
    color: 0x9146ff,
    normalizeHandle: normalizeTwitchLogin,
    async checkLive(handles) {
        const raw = await fetchLiveStreams(handles);
        const out = new Map<string, LiveStreamInfo>();

        for (const [key, s] of raw) {
            out.set(key, {
                streamId: s.id,
                platform: StreamPlatform.TWITCH,
                handle: s.user_login.toLowerCase(),
                displayName: s.user_name,
                title: s.title || "Live Stream",
                category: s.game_name || "Just Chatting",
                viewerCount: s.viewer_count,
                url: `https://www.twitch.tv/${s.user_login}`,
                thumbnailUrl:
                    s.thumbnail_url.replace("{width}", "1280").replace("{height}", "720") +
                    `?t=${Date.now()}`,
                startedAt: new Date(s.started_at),
            });
        }

        return out;
    },
};
