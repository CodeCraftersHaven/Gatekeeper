import { randomBytes } from "node:crypto";
import { env } from "@gatekeeper/config";
import { Prisma } from "@gatekeeper/database";
import { isValidTallySignature, listFormWebhooks, mapTallyWebhookFields, tallyWebhookUrl } from "../helpers/webhooks.js";
import { createWebhook } from "../requests/webhooks/createWebhook.js";
import { deleteWebhook } from "../requests/webhooks/deleteWebhook.js";
import { db } from "./db.js";

type WebhookRoute = {
    id: string;
    tallyFormId: string;
    webhookSecret: string | null;
};

export async function connectTallyWebhook(route: WebhookRoute, apiKey: string): Promise<boolean> {
    const url = tallyWebhookUrl(route.id, env.API_BASE_URL);
    if (!url) return false;

    const existing = (await listFormWebhooks(apiKey, route.tallyFormId))
        .filter((webhook) => webhook.url === url);
    if (route.webhookSecret && existing.some((webhook) => webhook.isEnabled)) return true;

    for (const webhook of existing) {
        await deleteWebhook(apiKey, webhook.id);
    }

    const signingSecret = randomBytes(32).toString("base64url");
    const claim = await db().tallyFormRoute.updateMany({
        where: { id: route.id, webhookSecret: route.webhookSecret },
        data: { webhookSecret: signingSecret },
    });
    if (claim.count === 0) return true;

    try {
        await createWebhook(apiKey, {
            formId: route.tallyFormId,
            url,
            signingSecret,
            eventTypes: ["FORM_RESPONSE"],
        });
    } catch (error) {
        await db().tallyFormRoute.updateMany({
            where: { id: route.id, webhookSecret: signingSecret },
            data: { webhookSecret: null },
        });
        throw error;
    }

    return true;
}

export async function disconnectTallyWebhook(route: WebhookRoute, apiKey: string): Promise<void> {
    const url = tallyWebhookUrl(route.id, env.API_BASE_URL);
    if (!url) return;

    for (const webhook of await listFormWebhooks(apiKey, route.tallyFormId)) {
        if (webhook.url === url) await deleteWebhook(apiKey, webhook.id);
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export type TallyWebhookResult =
    | { code: 200; status: "queued" | "duplicate" | "ignored"; notifyError?: unknown }
    | { code: 400 | 401; error: string };

/** Verifies one webhook delivery, queues the response for the bot and returns what to reply to Tally. */
export async function receiveTallyWebhook(input: {
    routeId: string;
    rawBody: string | Buffer | undefined;
    signature: unknown;
    body: unknown;
}): Promise<TallyWebhookResult> {
    const route = await db().tallyFormRoute.findUnique({ where: { id: input.routeId } });
    // Success stops Tally retrying a webhook left behind by a removed form.
    if (!route) return { code: 200, status: "ignored" };

    if (
        !route.webhookSecret ||
        !input.rawBody ||
        !isValidTallySignature(Buffer.from(input.rawBody), input.signature, route.webhookSecret)
    ) {
        return { code: 401, error: "Invalid signature" };
    }

    const body = isRecord(input.body) ? input.body : {};
    if (body.eventType !== "FORM_RESPONSE") return { code: 200, status: "ignored" };

    const data = isRecord(body.data) ? body.data : {};
    if (
        data.formId !== route.tallyFormId ||
        typeof data.submissionId !== "string" ||
        !data.submissionId ||
        !Array.isArray(data.fields)
    ) {
        return { code: 400, error: "Invalid form response" };
    }

    const qaJson = mapTallyWebhookFields(data.fields) as unknown as Prisma.InputJsonValue;
    try {
        await db().tallySubmission.create({
            data: {
                tallyFormRouteId: route.id,
                submissionId: data.submissionId,
                qaJson,
                pageSize: route.defaultPageSize,
                deliveryStatus: "pending",
            },
        });
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
            throw error;
        }
        const completed = await db().tallySubmission.updateMany({
            where: { tallyFormRouteId: route.id, submissionId: data.submissionId, isPartial: true },
            data: { qaJson, isPartial: false, deliveryStatus: "pending", deliveryStartedAt: null },
        });
        if (completed.count === 0) return { code: 200, status: "duplicate" };
    }

    try {
        await db().$executeRaw`SELECT pg_notify('tally_submission', '')`;
    } catch (notifyError) {
        // The bot also polls, so the response is only delayed.
        return { code: 200, status: "queued", notifyError };
    }

    return { code: 200, status: "queued" };
}
