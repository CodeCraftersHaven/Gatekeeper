import { createWebhook } from "../../requests/webhooks/createWebhook.js";
import { deleteWebhook } from "../../requests/webhooks/deleteWebhook.js";
import { listWebhookEvents } from "../../requests/webhooks/listWebhookEvents.js";
import { listWebhooks } from "../../requests/webhooks/listWebhooks.js";
import { retryWebhookEvent } from "../../requests/webhooks/retryWebhookEvent.js";
import { updateWebhook } from "../../requests/webhooks/updateWebhook.js";
import type { TallyWebhook } from "../../types.js";
import {
    ask,
    confirmOrStop,
    done,
    form,
    pick,
    pickForm,
    report,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";

async function fetchWebhooks(apiKey: string): Promise<TallyWebhook[]> {
    const webhooks: TallyWebhook[] = [];
    for (let page = 1; page <= 5; page += 1) {
        const result = await listWebhooks(apiKey, { page, limit: 100 });
        webhooks.push(...result.webhooks);
        if (!result.hasMore) break;
    }
    return webhooks;
}

function assertHttps(url: string): string {
    if (!URL.canParse(url) || new URL(url).protocol !== "https:") throw new TallyStop("Enter an `https://` address.");
    return url;
}

async function* pickWebhook(ctx: TallyFlowContext): TallyFlow<TallyWebhook> {
    const webhooks = await fetchWebhooks(ctx.apiKey);
    const id = yield* pick(
        "Choose a webhook",
        webhooks.map((item) => ({ label: item.url, value: item.id, description: `Form ${item.formId}` })),
        "No webhooks.",
    );
    const webhook = webhooks.find((item) => item.id === id);
    if (!webhook) throw new TallyStop("That webhook wasn't found.");
    return webhook;
}

export const webhookCategory: TallyCategory = {
    id: "webhooks",
    name: "Webhooks",
    description: "Where Tally sends new responses.",
    ownerOnly: true,
    actions: [
        {
            id: "list",
            label: "List webhooks",
            description: "Addresses and status",
            async *run(ctx) {
                const webhooks = await fetchWebhooks(ctx.apiKey);
                return report("## Webhooks", webhooks.map((item) =>
                    `- \`${item.formId}\` → \`${item.url}\` • ${item.isEnabled ? "on" : "off"}`), "No webhooks.");
            },
        },
        {
            id: "create",
            label: "Create a webhook",
            description: "Send a form's responses to a URL",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                const answers = yield* form("New webhook", [
                    { id: "url", label: "HTTPS URL", required: true },
                    { id: "secret", label: "Signing secret (optional)" },
                ]);
                const secret = answers.secret?.trim();
                await createWebhook(ctx.apiKey, {
                    formId: item.id,
                    url: assertHttps(answers.url?.trim() ?? ""),
                    eventTypes: ["FORM_RESPONSE"],
                    ...(secret ? { signingSecret: secret } : {}),
                });
                return done("Webhook created.");
            },
        },
        {
            id: "update",
            label: "Update a webhook",
            description: "Change its URL or turn it on/off",
            async *run(ctx) {
                const webhook = yield* pickWebhook(ctx);
                const change = yield* pick("What should change?", [
                    { label: "URL", value: "url" },
                    { label: webhook.isEnabled ? "Turn off" : "Turn on", value: "toggle" },
                ]);
                const url = change === "url" ? assertHttps(yield* ask("Webhook URL", "HTTPS URL", webhook.url)) : webhook.url;
                await updateWebhook(ctx.apiKey, webhook.id, {
                    url,
                    eventTypes: ["FORM_RESPONSE"],
                    isEnabled: change === "toggle" ? !webhook.isEnabled : webhook.isEnabled,
                });
                return done("Webhook updated.");
            },
        },
        {
            id: "delete",
            label: "Delete a webhook",
            description: "Stop sending to its URL",
            async *run(ctx) {
                const webhook = yield* pickWebhook(ctx);
                yield* confirmOrStop(`Delete the webhook to \`${webhook.url}\`?`);
                await deleteWebhook(ctx.apiKey, webhook.id);
                return done("Webhook deleted.");
            },
        },
        {
            id: "events",
            label: "Delivery history",
            description: "Recent deliveries of a webhook",
            async *run(ctx) {
                const webhook = yield* pickWebhook(ctx);
                const { events } = await listWebhookEvents(ctx.apiKey, webhook.id);
                return report("## Deliveries", events.map((event) =>
                    `- \`${event.id}\` • ${event.deliveryStatus} • ${event.statusCode ?? "no response"} • ${event.createdAt}`), "No deliveries.");
            },
        },
        {
            id: "retry",
            label: "Retry a delivery",
            description: "Send an event again",
            async *run(ctx) {
                const webhook = yield* pickWebhook(ctx);
                const { events } = await listWebhookEvents(ctx.apiKey, webhook.id);
                const id = yield* pick(
                    "Choose a delivery",
                    events.map((event) => ({ label: `${event.deliveryStatus} • ${event.createdAt}`, value: event.id })),
                    "No deliveries.",
                );
                await retryWebhookEvent(ctx.apiKey, webhook.id, id);
                return done("Delivery queued again.");
            },
        },
    ],
};
