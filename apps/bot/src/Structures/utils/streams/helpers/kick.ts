import { env } from "#utils";

interface KickTokenCache {
  accessToken: string;
  expiresAt: number;
}

export interface KickLiveStream {
  streamId: string;
  slug: string;
  displayName: string;
  title: string;
  category: string;
  viewerCount: number;
  url: string;
  thumbnailUrl?: string | undefined;
  startedAt?: Date | undefined;
}

interface KickChannelsResponse {
  data?: Array<{
    broadcaster_user_id: number;
    slug: string;
    stream_title?: string;
    category?: { name?: string };
    stream?: {
      is_live: boolean;
      viewer_count: number;
      start_time: string;
      thumbnail?: string;
    };
  }>;
}

let tokenCache: KickTokenCache | null = null;
let warnedMissingCreds = false;

export function normalizeKickSlug(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\/(www\.)?kick\.com\//i, "")
    .split(/[/?#]/)[0]
    .toLowerCase();
}

async function getKickAppToken(): Promise<string | null> {
  if (tokenCache && Date.now() < tokenCache.expiresAt) {
    return tokenCache.accessToken;
  }

  const clientId = env.KICK_CLIENT_ID;
  const clientSecret = env.KICK_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    if (!warnedMissingCreds) {
      console.warn("[KickHelper] Missing KICK_CLIENT_ID or KICK_CLIENT_SECRET — skipping Kick checks.");
      warnedMissingCreds = true;
    }
    return null;
  }

  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: clientId,
    client_secret: clientSecret,
  });

  const res = await fetch("https://id.kick.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
  });

  if (!res.ok) {
    throw new Error(`Kick OAuth failed: ${res.status} ${await res.text()}`);
  }

  const data = (await res.json()) as { access_token: string; expires_in: number };
  tokenCache = {
    accessToken: data.access_token,
    expiresAt: Date.now() + (data.expires_in - 60) * 1000,
  };

  return tokenCache.accessToken;
}

export async function fetchKickLiveStreams(
  slugs: string[]
): Promise<Map<string, KickLiveStream>> {
  const liveMap = new Map<string, KickLiveStream>();
  const uniqueSlugs = [...new Set(slugs.map(normalizeKickSlug).filter(Boolean))];
  if (uniqueSlugs.length === 0) return liveMap;

  const accessToken = await getKickAppToken();
  if (!accessToken) return liveMap;

  for (let i = 0; i < uniqueSlugs.length; i += 50) {
    const chunk = uniqueSlugs.slice(i, i + 50);
    const params = new URLSearchParams();
    for (const slug of chunk) params.append("slug", slug);

    const res = await fetch(`https://api.kick.com/public/v1/channels?${params}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (res.status === 429) {
      console.warn("[KickHelper] Rate limited (429); stopping batch for this cycle.");
      break;
    }

    if (!res.ok) {
      throw new Error(`Kick channels fetch failed: ${res.status} ${await res.text()}`);
    }

    const json = (await res.json()) as KickChannelsResponse;
    for (const channel of json.data ?? []) {
      if (!channel.stream?.is_live) continue;

      const slug = channel.slug.toLowerCase();
      liveMap.set(slug, {
        streamId: `${channel.broadcaster_user_id}-${channel.stream.start_time}`,
        slug,
        displayName: channel.slug,
        title: channel.stream_title || "Live on Kick",
        category: channel.category?.name || "Just Chatting",
        viewerCount: channel.stream.viewer_count,
        url: `https://kick.com/${slug}`,
        thumbnailUrl: channel.stream.thumbnail || undefined,
        startedAt: new Date(channel.stream.start_time),
      });
    }
  }

  return liveMap;
}
