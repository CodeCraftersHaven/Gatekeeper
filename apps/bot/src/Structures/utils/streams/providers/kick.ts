import { StreamPlatform } from "@prisma/client";
import type { LiveStreamInfo, StreamProvider } from "../index.js";
import { fetchKickLiveStreams, normalizeKickSlug } from "../helpers/index.js";

export const kickProvider: StreamProvider = {
  platform: StreamPlatform.KICK,
  label: "Kick",
  color: 0x53fc18,
  normalizeHandle: normalizeKickSlug,
  async checkLive(handles) {
    const streams = await fetchKickLiveStreams(handles);
    const out = new Map<string, LiveStreamInfo>();

    for (const [slug, stream] of streams) {
      out.set(slug, {
        streamId: stream.streamId,
        platform: StreamPlatform.KICK,
        handle: slug,
        displayName: stream.displayName,
        title: stream.title,
        category: stream.category,
        viewerCount: stream.viewerCount,
        url: stream.url,
        thumbnailUrl: stream.thumbnailUrl || undefined,
        startedAt: stream.startedAt! || undefined,
      });
    }

    return out;
  },
};
