import { tallyRequest } from "../../http.js";

/** POST /webhooks/{webhookId}/events/{eventId} */
export function retryWebhookEvent(apiKey: string, webhookId: string, eventId: string) {
    return tallyRequest<void>(
        apiKey,
        "POST",
        `/webhooks/${encodeURIComponent(webhookId)}/events/${encodeURIComponent(eventId)}`,
    );
}
