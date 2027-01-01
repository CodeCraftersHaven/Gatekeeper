import { tallyRequest } from "../../http.js";
import type { TallyDimensions, TallyPeriod } from "../../types.js";

/** GET /forms/{formId}/analytics/dimensions */
export function getDimensions(apiKey: string, formId: string, period?: TallyPeriod) {
    return tallyRequest<TallyDimensions>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/analytics/dimensions`, {
        query: { period },
    });
}
