import crypto from "node:crypto";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { prisma } from "@gatekeeper/database";
import { handleChatMessage } from "./handlers/chat.js";
import { handleKickEvent } from "./handlers/events.js";
import { env } from "@gatekeeper/config";

const PORT = Number(4010);
const HOST = "0.0.0.0";
const INTERNAL_SECRET = getInternalKickSecret(env.JWT_SECRET);
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

interface InternalEventPayload {
    eventType?: string;
    eventVersion?: string;
    payload?: unknown;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>) {
    res.writeHead(statusCode, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
}

function isAuthorized(req: IncomingMessage): boolean {
    if (!INTERNAL_SECRET) return true;

    const raw = req.headers["x-internal-secret"];
    const provided = Array.isArray(raw) ? raw[0] : raw;
    if (!provided) return false;

    const a = Buffer.from(provided);
    const b = Buffer.from(INTERNAL_SECRET);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readJsonBody(req: IncomingMessage): Promise<InternalEventPayload> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let totalBytes = 0;

        req.on("data", (chunk: Buffer) => {
            totalBytes += chunk.length;
            if (totalBytes > MAX_BODY_BYTES) {
                reject(new Error("PAYLOAD_TOO_LARGE"));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });

        req.on("end", () => {
            try {
                const raw = Buffer.concat(chunks).toString("utf8");
                resolve(raw ? (JSON.parse(raw) as InternalEventPayload) : {});
            } catch (err) {
                reject(err);
            }
        });

        req.on("error", reject);
    });
}

async function dispatchEvent(data: InternalEventPayload): Promise<void> {
    const eventType = data.eventType ?? "";
    const eventVersion = data.eventVersion ?? "1";

    if (eventType === "chat.message.sent") {
        await handleChatMessage(data.payload);
        return;
    }

    await handleKickEvent(eventType, eventVersion, data.payload);
}

const server = http.createServer(async (req, res) => {
    const url = req.url?.split("?")[0] ?? "/";

    if (req.method === "GET" && url === "/health") {
        sendJson(res, 200, { ok: true, service: "kick" });
        return;
    }

    if (req.method === "POST" && url === "/internal/events") {
        if (!isAuthorized(req)) {
            sendJson(res, 401, { ok: false, error: "Unauthorized" });
            return;
        }

        let body: InternalEventPayload;
        try {
            body = await readJsonBody(req);
        } catch (err) {
            const tooLarge = err instanceof Error && err.message === "PAYLOAD_TOO_LARGE";
            sendJson(res, tooLarge ? 413 : 400, {
                ok: false,
                error: tooLarge ? "Payload too large" : "Invalid JSON body",
            });
            return;
        }

        if (!body.eventType) {
            sendJson(res, 400, { ok: false, error: "Missing eventType" });
            return;
        }

        sendJson(res, 200, { ok: true });

        dispatchEvent(body).catch((err) => {
            console.error(`[KickWorker] Error handling ${body.eventType}:`, err);
        });
        return;
    }

    sendJson(res, 404, { ok: false, error: "Not found" });
});

if (!INTERNAL_SECRET) {
    console.warn(
        "[KickWorker] INTERNAL_API_SECRET is not set — /internal/events is unauthenticated."
    );
}

server.listen(PORT, HOST, () => {
    console.log(`[KickWorker] Listening on http://${HOST}:${PORT}`);
});

async function shutdown(signal: string) {
    console.log(`[KickWorker] Received ${signal}, shutting down...`);
    server.close(async () => {
        await prisma.$disconnect();
        process.exit(0);
    });
}

export function getInternalKickSecret(jwtSecret: string): string {
  return crypto
    .createHmac("sha256", jwtSecret)
    .update("gatekeeper:kick-internal-worker")
    .digest("hex");
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
