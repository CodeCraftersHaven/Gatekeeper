import { tallyRequest } from "../../http.js";

/** DELETE /forms/{formId} */
export function deleteForm(apiKey: string, formId: string) {
    return tallyRequest<void>(apiKey, "DELETE", `/forms/${encodeURIComponent(formId)}`);
}
