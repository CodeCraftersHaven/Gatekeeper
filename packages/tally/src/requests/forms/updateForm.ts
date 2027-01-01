import { tallyRequest } from "../../http.js";
import type { TallyUpdatedForm, TallyUpdateFormBody } from "../../types.js";

/** PATCH /forms/{formId} */
export function updateForm(apiKey: string, formId: string, body: TallyUpdateFormBody) {
    return tallyRequest<TallyUpdatedForm>(apiKey, "PATCH", `/forms/${encodeURIComponent(formId)}`, { body });
}
