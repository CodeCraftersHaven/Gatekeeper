import { tallyRequest } from "../../http.js";
import type { TallyUpdateWebhookBody } from "../../types.js";

/** PATCH /webhooks/{webhookId} */
export function updateWebhook(apiKey: string, webhookId: string, body: TallyUpdateWebhookBody) {
    return tallyRequest<void>(apiKey, "PATCH", `/webhooks/${encodeURIComponent(webhookId)}`, { body });
}
