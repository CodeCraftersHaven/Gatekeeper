import { tallyRequest } from "../../http.js";
import type { TallyMetrics, TallyPeriod } from "../../types.js";

/** GET /forms/{formId}/analytics/metrics */
export function getMetrics(apiKey: string, formId: string, period?: TallyPeriod) {
    return tallyRequest<TallyMetrics>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/analytics/metrics`, {
        query: { period },
    });
}
