import { tallyRequest } from "../../http.js";
import type { TallyBlocks } from "../../types.js";

/** GET /forms/{formId}/blocks */
export function listBlocks(apiKey: string, formId: string) {
    return tallyRequest<TallyBlocks>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/blocks`);
}
