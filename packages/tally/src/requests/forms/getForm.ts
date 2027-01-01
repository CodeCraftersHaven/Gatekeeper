import { tallyRequest } from "../../http.js";
import type { TallyForm } from "../../types.js";

/** GET /forms/{formId} */
export function getForm(apiKey: string, formId: string) {
    return tallyRequest<TallyForm>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}`);
}
