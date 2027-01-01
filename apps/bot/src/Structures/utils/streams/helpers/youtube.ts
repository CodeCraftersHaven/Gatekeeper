export interface YouTubeLiveStream {
  streamId: string;
  handle: string;
  displayName: string;
  title: string;
  category?: string;
  url: string;
  thumbnailUrl?: string;
}

export function normalizeYouTubeHandle(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/(www\.)?youtube\.com\/(@|channel\/|c\/)?/i, "")
    .split(/[/?#]/)[0]
    .replace(/^@/, "")
    .toLowerCase();
}

function buildLiveEndpoint(handle: string): string {
  if (/^uc[a-z0-9_-]{20,}$/i.test(handle)) {
    return `https://www.youtube.com/channel/${handle}/live`;
  }
  return `https://www.youtube.com/@${handle}/live`;
}

function extractMetaContent(html: string, key: string): string | undefined {
  const match = html.match(
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content=["']([^"']+)["']`, "i")
  );
  return match?.[1];
}

export async function fetchYouTubeLiveStreams(
  handles: string[]
): Promise<Map<string, YouTubeLiveStream>> {
  const liveMap = new Map<string, YouTubeLiveStream>();
  const uniqueHandles = [...new Set(handles.map(normalizeYouTubeHandle).filter(Boolean))];
  if (uniqueHandles.length === 0) return liveMap;

  for (const handle of uniqueHandles) {
    try {
      const res = await fetch(buildLiveEndpoint(handle), {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; GatekeeperBot/1.0)",
          "Accept-Language": "en-US,en;q=0.9",
        },
        redirect: "follow",
      });

      if (!res.ok) continue;

      const html = await res.text();
      const isLive =
        html.includes('"isLive":true') || html.includes('"isLiveBroadcast":true');
      if (!isLive) continue;

      const canonical = extractMetaContent(html, "og:url") ?? res.url;
      const videoId = canonical.match(/[?&]v=([a-zA-Z0-9_-]{11})/)?.[1];
      if (!videoId) continue;

      const rawTitle = extractMetaContent(html, "og:title") ?? "Live on YouTube";
      const title = rawTitle.replace(/\s*-\s*YouTube$/i, "").trim() || "Live on YouTube";
      const categoryMatch = html.match(/"category":\s*("(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})|[^"\\\x00-\x1f])*")/);
      const category: string | undefined = categoryMatch ? JSON.parse(categoryMatch[1]) : undefined;

      liveMap.set(handle, {
        streamId: videoId,
        handle,
        displayName: handle,
        title,
        ...(category ? { category } : {}),
        url: `https://www.youtube.com/watch?v=${videoId}`,
        thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
      });
    } catch (err) {
      console.error(`[YouTubeHelper] Failed checking ${handle}:`, err);
    }
  }

  return liveMap;
}
