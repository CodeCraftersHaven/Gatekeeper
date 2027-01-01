import { tallyRequest } from "../../http.js";
import type { TallyFormList, TallyListFormsQuery } from "../../types.js";

/** GET /forms */
export function listForms(apiKey: string, query?: TallyListFormsQuery) {
    return tallyRequest<TallyFormList>(apiKey, "GET", "/forms", { query });
}
