import { env } from "#utils";

interface TwitchTokenCache {
    accessToken: string;
    expiresAt: number;
}

export interface TwitchStream {
    id: string;
    user_id: string;
    user_login: string;
    user_name: string;
    game_name: string;
    title: string;
    viewer_count: number;
    started_at: string;
    thumbnail_url: string;
}

let tokenCache: TwitchTokenCache | null = null;

async function getAppAccessToken(): Promise<string> {
    if (tokenCache && Date.now() < tokenCache.expiresAt) {
        return tokenCache.accessToken;
    }

    const clientId = env.TWITCH_CLIENT_ID;
    const clientSecret = env.TWITCH_CLIENT_SECRET;

    if (!clientId || !clientSecret) {
        throw new Error("Missing TWITCH_CLIENT_ID or TWITCH_CLIENT_SECRET in env.");
    }

    const params = new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "client_credentials",
    });

    const res = await fetch(`https://id.twitch.tv/oauth2/token?${params}`, {
        method: "POST",
    });

    if (!res.ok) {
        throw new Error(`Twitch OAuth failed: ${res.status} ${await res.text()}`);
    }

    const data = (await res.json()) as { access_token: string; expires_in: number };
    tokenCache = {
        accessToken: data.access_token,
        // Refresh 60 seconds early to avoid edge expirations
        expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    };

    return tokenCache.accessToken;
}

/**
 * Normalizes a Twitch username or URL (e.g. https://twitch.tv/SomeUser) to lowercase login.
 */
export function normalizeTwitchLogin(input: string): string {
    return input
        .trim()
        .replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "")
        .split(/[/?#]/)[0]
        .toLowerCase();
}

/**
 * Batch-fetches live streams for up to 100 Twitch logins at a time.
 */
export async function fetchLiveStreams(logins: string[]): Promise<Map<string, TwitchStream>> {
    const uniqueLogins = [...new Set(logins.map((l) => l.toLowerCase()))];
    const liveMap = new Map<string, TwitchStream>();
    if (uniqueLogins.length === 0) return liveMap;

    const accessToken = await getAppAccessToken();
    const clientId = env.TWITCH_CLIENT_ID;

    // Twitch Helix allows max 100 user_login query params per request
    for (let i = 0; i < uniqueLogins.length; i += 100) {
        const chunk = uniqueLogins.slice(i, i + 100);
        const params = new URLSearchParams();
        for (const login of chunk) params.append("user_login", login);

        const res = await fetch(`https://api.twitch.tv/helix/streams?${params}`, {
            headers: {
                "Client-ID": clientId,
                Authorization: `Bearer ${accessToken}`,
            },
        });

        if (!res.ok) {
            throw new Error(`Twitch Helix /streams failed: ${res.status} ${await res.text()}`);
        }

        const body = (await res.json()) as { data: TwitchStream[] };
        for (const stream of body.data) {
            liveMap.set(stream.user_login.toLowerCase(), stream);
        }
    }

    return liveMap;
}
