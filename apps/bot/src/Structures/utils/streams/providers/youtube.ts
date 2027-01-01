import { StreamPlatform } from "@prisma/client";
import type { LiveStreamInfo, StreamProvider } from "../index.js";
import { fetchYouTubeLiveStreams, normalizeYouTubeHandle } from "../helpers/index.js";

export const youtubeProvider: StreamProvider = {
  platform: StreamPlatform.YOUTUBE,
  label: "YouTube",
  color: 0xff0000,
  normalizeHandle: normalizeYouTubeHandle,
  async checkLive(handles) {
    const streams = await fetchYouTubeLiveStreams(handles);
    const out = new Map<string, LiveStreamInfo>();

    for (const [handle, stream] of streams) {
      out.set(handle, {
        streamId: stream.streamId,
        platform: StreamPlatform.YOUTUBE,
        handle,
        displayName: stream.displayName,
        title: stream.title,
        ...(stream.category ? { category: stream.category } : {}),
        url: stream.url,
        thumbnailUrl: stream.thumbnailUrl,
      });
    }

    return out;
  },
};
