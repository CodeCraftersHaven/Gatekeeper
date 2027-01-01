import { tallyRequest } from "../../http.js";
import type { TallyPeriod, TallyVisits } from "../../types.js";

/** GET /forms/{formId}/analytics/visits */
export function getVisits(apiKey: string, formId: string, period?: TallyPeriod) {
    return tallyRequest<TallyVisits>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/analytics/visits`, {
        query: { period },
    });
}
