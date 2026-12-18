import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";

const KICK_PUBLIC_KEY_URL = "https://api.kick.com/public/v1/public-key";
const KEY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const REFRESH_COOLDOWN_MS = 5 * 60 * 1000;
const MAX_TIMESTAMP_AGE_MS = 5 * 60 * 1000;

let cachedPublicKey: string | null = null;
let keyFetchedAt = 0;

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

export async function registerKickRoutes(app: FastifyInstance) {
    app.get("/kick/callback", async (req, reply) => {
        const { code, state, error } = req.query as {
            code?: string;
            state?: string;
            error?: string;
        };

        if (error || !code) {
            return reply.code(400).send({ ok: false, error: error ?? "Missing OAuth code" });
        }

        return reply.send({ ok: true, linked: true, state: state ?? null });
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

            const eventType = String(req.headers["kick-event-type"] ?? "");
            const eventVersion = String(req.headers["kick-event-version"] ?? "");

            reply.code(200).send({ ok: true });

            void eventType;
            void eventVersion;
            void parsed;
        });
    });
}
