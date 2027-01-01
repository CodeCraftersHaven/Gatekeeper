import { tallyRequest } from "../../http.js";
import type { TallyDropOff, TallyPeriod } from "../../types.js";

/** GET /forms/{formId}/analytics/drop-off */
export function getDropOff(apiKey: string, formId: string, period?: TallyPeriod) {
    return tallyRequest<TallyDropOff>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/analytics/drop-off`, {
        query: { period },
    });
}
