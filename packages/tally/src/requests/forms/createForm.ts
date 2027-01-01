import { tallyRequest } from "../../http.js";
import type { TallyCreatedForm, TallyCreateFormBody } from "../../types.js";

/** POST /forms */
export function createForm(apiKey: string, body: TallyCreateFormBody) {
    return tallyRequest<TallyCreatedForm>(apiKey, "POST", "/forms", { body });
}
