import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import { prisma } from "@gatekeeper/database";
import { env } from "@gatekeeper/config";

const KICK_PUBLIC_KEY_URL = "https://api.kick.com/public/v1/public-key";
const KICK_AUTH_URL = "https://id.kick.com/oauth/authorize";
const KICK_TOKEN_URL = "https://id.kick.com/oauth/token";
const KICK_API_BASE = "https://api.kick.com/public/v1";

const KEY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_TIMESTAMP_AGE_MS = 5 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

const KICK_DEFAULT_SCOPES = [
    "user:read",
    "channel:read",
    "chat:write",
    "events:subscribe",
] as const;

let cachedPublicKey: string | null = null;
let keyFetchedAt = 0;

function isPrismaUniqueError(err: unknown): boolean {
    return (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: string }).code === "P2002"
    );
}

function toBase64Url(buf: Buffer): string {
    return buf
        .toString("base64")
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
    const codeVerifier = toBase64Url(crypto.randomBytes(32));
    const codeChallenge = toBase64Url(
        crypto.createHash("sha256").update(codeVerifier).digest()
    );
    return { codeVerifier, codeChallenge };
}

function getInternalKickSecret(): string {
    const jwtSecret = env.JWT_SECRET;
    if (!jwtSecret) return "";
    return crypto
        .createHmac("sha256", jwtSecret)
        .update("gatekeeper:kick-internal-worker")
        .digest("hex");
}

function getKickRedirectUri(): string {
    if (env.KICK_REDIRECT_URI) {
        return env.KICK_REDIRECT_URI;
    }
    const base = (env.API_BASE_URL).replace(/\/+$/, "");
    return `${base}/kick/callback`;
}

async function getKickPublicKey(forceRefresh = false): Promise<string | null> {
    const now = Date.now();

    if (cachedPublicKey && !forceRefresh && now - keyFetchedAt < KEY_CACHE_TTL_MS) {
        return cachedPublicKey;
    }

    if (forceRefresh && cachedPublicKey && now - keyFetchedAt < REFRESH_COOLDOWN_MS) {
        return cachedPublicKey;
    }

    const res = await fetch(KICK_PUBLIC_KEY_URL);
    if (!res.ok) {
        console.error(`[KickWebhook] Failed to fetch public key: ${res.status}`);
        return cachedPublicKey;
    }

    const json = (await res.json()) as { data?: { public_key?: string } };
    const pem = json.data?.public_key;
    if (!pem) return cachedPublicKey;

    cachedPublicKey = pem;
    keyFetchedAt = now;
    return cachedPublicKey;
}

function verifyWithPem(
    publicKey: string,
    signedContent: string,
    signatureBase64: string
): boolean {
    try {
        const verifier = crypto.createVerify("RSA-SHA256");
        verifier.update(signedContent);
        verifier.end();
        return verifier.verify(publicKey, Buffer.from(signatureBase64, "base64"));
    } catch {
        return false;
    }
}

async function verifyKickSignature(
    rawBody: string,
    headers: Record<string, unknown>
): Promise<boolean> {
    const messageId = String(headers["kick-event-message-id"] ?? "");
    const timestamp = String(headers["kick-event-message-timestamp"] ?? "");
    const signature = String(headers["kick-event-signature"] ?? "");

    if (!messageId || !timestamp || !signature) return false;

    const tsMs = Date.parse(timestamp);
    if (Number.isNaN(tsMs) || Math.abs(Date.now() - tsMs) > MAX_TIMESTAMP_AGE_MS) {
        return false;
    }

    const signedContent = `${messageId}.${timestamp}.${rawBody}`;

    const publicKey = await getKickPublicKey(false);
    if (!publicKey) return false;

    if (verifyWithPem(publicKey, signedContent, signature)) {
        return true;
    }

    const refreshedKey = await getKickPublicKey(true);
    if (!refreshedKey || refreshedKey === publicKey) return false;

    return verifyWithPem(refreshedKey, signedContent, signature);
}

interface KickTokenResponse {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
}

interface KickUserProfile {
    user_id?: number;
    name?: string;
}

interface KickChannelProfile {
    broadcaster_user_id?: number;
    slug?: string;
}

async function fetchKickIdentity(accessToken: string): Promise<{
    broadcasterUserId: number;
    slug: string;
    displayName: string | null;
}> {
    const headers = { Authorization: `Bearer ${accessToken}` };

    const [userRes, channelRes] = await Promise.all([
        fetch(`${KICK_API_BASE}/users`, { headers }),
        fetch(`${KICK_API_BASE}/channels`, { headers }),
    ]);

    if (!userRes.ok) {
        throw new Error(`Failed to fetch Kick user profile (${userRes.status})`);
    }

    const userJson = (await userRes.json()) as { data?: KickUserProfile[] };
    const user = userJson.data?.[0];

    let channel: KickChannelProfile | undefined;
    if (channelRes.ok) {
        const channelJson = (await channelRes.json()) as {
            data?: KickChannelProfile[];
        };
        channel = channelJson.data?.[0];
    }

    const broadcasterUserId = channel?.broadcaster_user_id ?? user?.user_id;
    if (!broadcasterUserId) {
        throw new Error("Kick profile response did not include a user/broadcaster ID");
    }

    const displayName = user?.name ?? null;
    const slug =
        channel?.slug ??
        (displayName
            ? displayName.toLowerCase().replace(/[^a-z0-9_-]/g, "")
            : String(broadcasterUserId));

    return { broadcasterUserId, slug, displayName };
}

async function forwardToKickWorker(
    eventType: string,
    eventVersion: string,
    payload: Record<string, unknown>
): Promise<void> {
    const workerUrl = (
        process.env.KICK_WORKER_URL ?? "http://kick:4010"
    ).replace(/\/+$/, "");

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };

    const internalSecret = getInternalKickSecret();
    if (internalSecret) {
        headers["x-internal-secret"] = internalSecret;
    }

    const res = await fetch(`${workerUrl}/internal/events`, {
        method: "POST",
        headers,
        body: JSON.stringify({ eventType, eventVersion, payload }),
    });

    if (!res.ok) {
        console.error(
            `[KickWebhook] Worker rejected ${eventType} (${res.status}): ${await res.text()}`
        );
    }
}

export async function pruneKickWebhookDeliveries(retentionHours = 48) {
    const cutoff = new Date(Date.now() - retentionHours * 60 * 60 * 1000);
    const { count } = await prisma.kickWebhookDelivery.deleteMany({
        where: { receivedAt: { lt: cutoff } },
    });
    return count;
}

export async function registerKickRoutes(app: FastifyInstance) {
    app.get("/kick/auth", async (req, reply) => {
        const clientId = process.env.KICK_CLIENT_ID;
        if (!clientId) {
            return reply.code(500).send({ ok: false, error: "Missing KICK_CLIENT_ID" });
        }

        const { guildId, userId, redirectTo, format } = req.query as {
            guildId?: string;
            userId?: string;
            redirectTo?: string;
            format?: string;
        };

        const state = toBase64Url(crypto.randomBytes(24));
        const { codeVerifier, codeChallenge } = generatePkcePair();
        const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);

        await prisma.kickOAuthState.create({
            data: {
                state,
                codeVerifier,
                guildId: guildId ?? null,
                userId: userId ?? null,
                redirectTo: redirectTo ?? null,
                expiresAt,
            },
        });

        const params = new URLSearchParams({
            response_type: "code",
            client_id: clientId,
            redirect_uri: getKickRedirectUri(),
            scope: KICK_DEFAULT_SCOPES.join(" "),
            code_challenge: codeChallenge,
            code_challenge_method: "S256",
            state,
        });

        const url = `${KICK_AUTH_URL}?${params.toString()}`;

        if (format === "json") {
            return reply.send({ ok: true, url, state, expiresAt });
        }

        return reply.redirect(url);
    });

    app.get("/kick/callback", async (req, reply) => {
        const { code, state, error } = req.query as {
            code?: string;
            state?: string;
            error?: string;
        };

        if (error || !code || !state) {
            return reply
                .code(400)
                .send({ ok: false, error: error ?? "Missing OAuth code or state" });
        }

        const clientId = process.env.KICK_CLIENT_ID;
        const clientSecret = process.env.KICK_CLIENT_SECRET;
        if (!clientId || !clientSecret) {
            return reply.code(500).send({
                ok: false,
                error: "Missing KICK_CLIENT_ID or KICK_CLIENT_SECRET",
            });
        }

        const record = await prisma.kickOAuthState.findUnique({
            where: { state },
        });

        if (!record) {
            return reply
                .code(400)
                .send({ ok: false, error: "Invalid or already-used OAuth state" });
        }

        await prisma.kickOAuthState.delete({ where: { id: record.id } });

        if (record.expiresAt.getTime() <= Date.now()) {
            return reply.code(400).send({ ok: false, error: "Expired OAuth state" });
        }

        const tokenRes = await fetch(KICK_TOKEN_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                client_id: clientId,
                client_secret: clientSecret,
                redirect_uri: getKickRedirectUri(),
                code,
                code_verifier: record.codeVerifier,
            }),
        });

        if (!tokenRes.ok) {
            const errText = await tokenRes.text();
            console.error(
                `[KickOAuth] Token exchange failed (${tokenRes.status}):`,
                errText
            );
            return reply
                .code(502)
                .send({ ok: false, error: "Kick token exchange failed" });
        }

        const tokens = (await tokenRes.json()) as KickTokenResponse;
        const identity = await fetchKickIdentity(tokens.access_token);
        const tokenExpiresAt = new Date(Date.now() + tokens.expires_in * 1000);
        const scopes = tokens.scope
            ? tokens.scope.split(/\s+/).filter(Boolean)
            : [...KICK_DEFAULT_SCOPES];

        await prisma.kickChannel.upsert({
            where: { broadcasterUserId: identity.broadcasterUserId },
            create: {
                broadcasterUserId: identity.broadcasterUserId,
                slug: identity.slug,
                displayName: identity.displayName,
                accessToken: tokens.access_token,
                refreshToken: tokens.refresh_token ?? "",
                tokenExpiresAt,
                scopes,
                guildId: record.guildId,
                linkedByUserId: record.userId,
            },
            update: {
                slug: identity.slug,
                displayName: identity.displayName,
                accessToken: tokens.access_token,
                ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
                tokenExpiresAt,
                scopes,
                ...(record.guildId ? { guildId: record.guildId } : {}),
                ...(record.userId ? { linkedByUserId: record.userId } : {}),
            },
        });

        if (record.redirectTo) {
            return reply.redirect(record.redirectTo);
        }

        return reply.send({
            ok: true,
            linked: true,
            broadcasterUserId: identity.broadcasterUserId,
            slug: identity.slug,
        });
    });

    app.register(async function kickWebhookScope(scope) {
        scope.addContentTypeParser(
            "application/json",
            { parseAs: "string" },
            (req, body, done) => {
                try {
                    const raw = typeof body === "string" ? body : body.toString("utf8");
                    const parsed = raw ? JSON.parse(raw) : {};
                    done(null, { raw, parsed });
                } catch (err) {
                    done(err as Error, undefined);
                }
            }
        );

        scope.post("/webhooks/kick", async (req, reply) => {
            const { raw, parsed } = req.body as {
                raw: string;
                parsed: Record<string, unknown>;
            };

            const isValid = await verifyKickSignature(
                raw,
                req.headers as Record<string, unknown>
            );

            if (!isValid) {
                return reply.code(401).send({ ok: false, error: "Invalid signature" });
            }

            const messageId = String(req.headers["kick-event-message-id"] ?? "");
            const eventType = String(req.headers["kick-event-type"] ?? "unknown");
            const eventVersion = String(req.headers["kick-event-version"] ?? "1");

            if (!messageId) {
                return reply.code(400).send({ ok: false, error: "Missing message ID" });
            }

            try {
                await prisma.kickWebhookDelivery.create({
                    data: { messageId, eventType },
                });
            } catch (err) {
                if (isPrismaUniqueError(err)) {
                    return reply.code(200).send({ ok: true, duplicate: true });
                }
                throw err;
            }

            reply.code(200).send({ ok: true });

            forwardToKickWorker(eventType, eventVersion, parsed).catch((err) => {
                console.error(`[KickWebhook] Failed forwarding ${eventType}:`, err);
            });
        });
    });
}
