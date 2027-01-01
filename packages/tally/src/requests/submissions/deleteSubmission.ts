import { tallyRequest } from "../../http.js";

/** DELETE /forms/{formId}/submissions/{submissionId} */
export function deleteSubmission(apiKey: string, formId: string, submissionId: string) {
    return tallyRequest<void>(
        apiKey,
        "DELETE",
        `/forms/${encodeURIComponent(formId)}/submissions/${encodeURIComponent(submissionId)}`,
    );
}
