import { tallyRequest } from "../../http.js";
import type { TallySubmissionDetail } from "../../types.js";

/** GET /forms/{formId}/submissions/{submissionId} */
export function getSubmission(apiKey: string, formId: string, submissionId: string) {
    return tallyRequest<TallySubmissionDetail>(
        apiKey,
        "GET",
        `/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
    );
}
