import { prisma } from "@gatekeeper/database";

const KICK_API_BASE = "https://api.kick.com/public/v1";
const KICK_TOKEN_URL = "https://id.kick.com/oauth/token";
const REFRESH_BUFFER_MS = 60 * 1000;

type KickChannelRecord = NonNullable<
    Awaited<ReturnType<typeof prisma.kickChannel.findUnique>>
>;

interface KickTokenResponse {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
}

export interface KickRequestResult<T = unknown> {
    ok: boolean;
    status: number;
    data: T | null;
}

const refreshInFlight = new Map<number, Promise<KickChannelRecord>>();

async function refreshChannelToken(
    channel: KickChannelRecord
): Promise<KickChannelRecord> {
    const existing = refreshInFlight.get(channel.broadcasterUserId);
    if (existing) return existing;

    const task = (async () => {
        const clientId = process.env.KICK_CLIENT_ID;
        const clientSecret = process.env.KICK_CLIENT_SECRET;

        if (!clientId || !clientSecret) {
            throw new Error("Missing KICK_CLIENT_ID or KICK_CLIENT_SECRET");
        }

        const params = new URLSearchParams({
            grant_type: "refresh_token",
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: channel.refreshToken,
        });

        const res = await fetch(KICK_TOKEN_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: params,
        });

        if (!res.ok) {
            throw new Error(
                `Kick token refresh failed for ${channel.broadcasterUserId}: ${res.status} ${await res.text()}`
            );
        }

        const data = (await res.json()) as KickTokenResponse;
        const tokenExpiresAt = new Date(Date.now() + data.expires_in * 1000);

        return prisma.kickChannel.update({
            where: { id: channel.id },
            data: {
                accessToken: data.access_token,
                refreshToken: data.refresh_token ?? channel.refreshToken,
                tokenExpiresAt,
                ...(data.scope ? { scopes: data.scope.split(/\s+/).filter(Boolean) } : {}),
            },
        });
    })();

    refreshInFlight.set(channel.broadcasterUserId, task);

    try {
        return await task;
    } finally {
        refreshInFlight.delete(channel.broadcasterUserId);
    }
}

async function getValidChannel(
    broadcasterUserId: number,
    forceRefresh = false
): Promise<KickChannelRecord> {
    const channel = await prisma.kickChannel.findUnique({
        where: { broadcasterUserId },
    });

    if (!channel) {
        throw new Error(`No KickChannel record found for broadcaster ${broadcasterUserId}`);
    }

    const expiresSoon = channel.tokenExpiresAt.getTime() - Date.now() < REFRESH_BUFFER_MS;
    if (forceRefresh || expiresSoon) {
        return refreshChannelToken(channel);
    }

    return channel;
}

export async function kickRequest<T = unknown>(
    broadcasterUserId: number,
    path: string,
    init: RequestInit = {},
    retried = false
): Promise<KickRequestResult<T>> {
    const channel = await getValidChannel(broadcasterUserId, retried);

    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${channel.accessToken}`);
    if (init.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
    }

    const res = await fetch(`${KICK_API_BASE}${path}`, {
        ...init,
        headers,
    });

    if (res.status === 401 && !retried) {
        return kickRequest<T>(broadcasterUserId, path, init, true);
    }

    const text = await res.text();
    let data: T | null = null;
    if (text) {
        try {
            data = JSON.parse(text) as T;
        } catch {
            data = null;
        }
    }

    if (!res.ok) {
        console.error(
            `[KickClient] ${init.method ?? "GET"} ${path} failed (${res.status}):`,
            text || "(empty body)"
        );
    }

    return { ok: res.ok, status: res.status, data };
}

export interface SendChatMessageOptions {
    broadcasterUserId: number;
    content: string;
    replyToMessageId?: string;
    mode?: "bot" | "user";
}

export async function sendChatMessage(options: SendChatMessageOptions) {
    const channel = await getValidChannel(options.broadcasterUserId);
    const type = options.mode ?? (channel.postMode === "USER" ? "user" : "bot");

    const payload: Record<string, unknown> = {
        content: options.content.slice(0, 500),
        type,
    };

    if (type === "user") {
        payload.broadcaster_user_id = options.broadcasterUserId;
    }

    if (options.replyToMessageId) {
        payload.reply_to_message_id = options.replyToMessageId;
    }

    return kickRequest(options.broadcasterUserId, "/chat", {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function deleteChatMessage(broadcasterUserId: number, messageId: string) {
    return kickRequest(broadcasterUserId, `/chat/${encodeURIComponent(messageId)}`, {
        method: "DELETE",
    });
}

export interface BanUserOptions {
    broadcasterUserId: number;
    userId: number;
    durationMinutes?: number;
    reason?: string;
}

export async function banOrTimeoutUser(options: BanUserOptions) {
    const payload: Record<string, unknown> = {
        broadcaster_user_id: options.broadcasterUserId,
        user_id: options.userId,
    };

    if (options.durationMinutes && options.durationMinutes > 0) {
        payload.duration = options.durationMinutes;
    }
    if (options.reason) {
        payload.reason = options.reason.slice(0, 100);
    }

    return kickRequest(options.broadcasterUserId, "/moderation/bans", {
        method: "POST",
        body: JSON.stringify(payload),
    });
}

export async function unbanUser(broadcasterUserId: number, userId: number) {
    return kickRequest(broadcasterUserId, "/moderation/bans", {
        method: "DELETE",
        body: JSON.stringify({
            broadcaster_user_id: broadcasterUserId,
            user_id: userId,
        }),
    });
}
