import { tallyRequest } from "../../http.js";
import type { TallyCreatedWebhook, TallyCreateWebhookBody } from "../../types.js";

/** POST /webhooks */
export function createWebhook(apiKey: string, body: TallyCreateWebhookBody) {
    return tallyRequest<TallyCreatedWebhook>(apiKey, "POST", "/webhooks", { body });
}
