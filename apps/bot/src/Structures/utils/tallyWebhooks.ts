import { randomBytes } from "node:crypto";
import { env } from "@gatekeeper/config";
import type { PrismaClient } from "@gatekeeper/database";
import { createTallyWebhook, deleteTallyWebhook, listTallyWebhooks } from "./tallyApi.js";

type WebhookRoute = {
    id: string;
    tallyFormId: string;
    webhookSecret: string | null;
};

/** Tally can only deliver to a publicly reachable address. */
export function tallyWebhookUrl(routeId: string, apiBaseUrl: string = env.API_BASE_URL): string | null {
    const url = new URL(`${apiBaseUrl.replace(/\/+$/, "")}/tally/webhook/${encodeURIComponent(routeId)}`);
    const isLocal = /^(localhost|127\..*|0\.0\.0\.0|\[::1\]|host\.docker\.internal)$/.test(url.hostname);
    return isLocal ? null : url.toString();
}

/** Returns false when the API has no public address for Tally to call. */
export async function connectTallyWebhook(
    prisma: PrismaClient,
    route: WebhookRoute,
    apiKey: string,
): Promise<boolean> {
    const url = tallyWebhookUrl(route.id);
    if (!url) return false;

    const existing = (await listTallyWebhooks(apiKey, route.tallyFormId))
        .filter((webhook) => webhook.url === url);
    if (route.webhookSecret && existing.some((webhook) => webhook.isEnabled)) return true;

    for (const webhook of existing) {
        await deleteTallyWebhook(apiKey, webhook.id);
    }

    // Saved before creating, so that an immediate delivery can already be verified.
    const signingSecret = randomBytes(32).toString("base64url");
    const claim = await prisma.tallyFormRoute.updateMany({
        where: { id: route.id, webhookSecret: route.webhookSecret },
        data: { webhookSecret: signingSecret },
    });
    if (claim.count === 0) return true;

    try {
        await createTallyWebhook(apiKey, { formId: route.tallyFormId, url, signingSecret });
    } catch (error) {
        await prisma.tallyFormRoute.updateMany({
            where: { id: route.id, webhookSecret: signingSecret },
            data: { webhookSecret: null },
        });
        throw error;
    }

    return true;
}

export async function disconnectTallyWebhook(route: WebhookRoute, apiKey: string): Promise<void> {
    const url = tallyWebhookUrl(route.id);
    if (!url) return;

    for (const webhook of await listTallyWebhooks(apiKey, route.tallyFormId)) {
        if (webhook.url === url) await deleteTallyWebhook(apiKey, webhook.id);
    }
}
