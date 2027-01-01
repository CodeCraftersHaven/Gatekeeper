import { tallyRequest } from "../../http.js";
import type { TallyListWebhookEventsQuery, TallyWebhookEventList } from "../../types.js";

/** GET /webhooks/{webhookId}/events */
export function listWebhookEvents(apiKey: string, webhookId: string, query?: TallyListWebhookEventsQuery) {
    return tallyRequest<TallyWebhookEventList>(apiKey, "GET", `/webhooks/${encodeURIComponent(webhookId)}/events`, {
        query,
    });
}
