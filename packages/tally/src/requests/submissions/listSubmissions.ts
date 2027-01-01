import { tallyRequest } from "../../http.js";
import type { TallyListSubmissionsQuery, TallySubmissionList } from "../../types.js";

/** GET /forms/{formId}/submissions (one page; see `fetchTallySubmissions` for all pages) */
export function listSubmissions(apiKey: string, formId: string, query?: TallyListSubmissionsQuery) {
    return tallyRequest<TallySubmissionList>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/submissions`, {
        query,
    });
}
