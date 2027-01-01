import { tallyRequest } from "../../http.js";
import type { TallyPeriod, TallySubmissionCounts } from "../../types.js";

/** GET /forms/{formId}/analytics/submissions */
export function getSubmissionCounts(apiKey: string, formId: string, period?: TallyPeriod) {
    return tallyRequest<TallySubmissionCounts>(
        apiKey,
        "GET",
        `/forms/${encodeURIComponent(formId)}/analytics/submissions`,
        { query: { period } },
    );
}
