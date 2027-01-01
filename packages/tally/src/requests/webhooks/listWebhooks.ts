import { tallyRequest } from "../../http.js";
import type { TallyListWebhooksQuery, TallyWebhookList } from "../../types.js";

/** GET /webhooks (one page; see `listFormWebhooks` for all of a form's webhooks) */
export function listWebhooks(apiKey: string, query?: TallyListWebhooksQuery) {
    return tallyRequest<TallyWebhookList>(apiKey, "GET", "/webhooks", { query });
}
