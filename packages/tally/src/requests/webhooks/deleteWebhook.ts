import { tallyRequest } from "../../http.js";

/** DELETE /webhooks/{webhookId} */
export function deleteWebhook(apiKey: string, webhookId: string) {
    return tallyRequest<void>(apiKey, "DELETE", `/webhooks/${encodeURIComponent(webhookId)}`);
}
