import { tallyRequest } from "../../http.js";
import type { TallyUpdateBlocksBody } from "../../types.js";

/** PATCH /forms/{formId}/blocks */
export function updateBlocks(apiKey: string, formId: string, body: TallyUpdateBlocksBody) {
    return tallyRequest<void>(apiKey, "PATCH", `/forms/${encodeURIComponent(formId)}/blocks`, { body });
}
