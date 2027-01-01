import { tallyRequest } from "../../http.js";
import type { TallyUpdateQuestionBody } from "../../types.js";

/** PATCH /forms/{formId}/questions/{questionId} */
export function updateQuestion(apiKey: string, formId: string, questionId: string, body: TallyUpdateQuestionBody) {
    return tallyRequest<void>(
        apiKey,
        "PATCH",
        `/forms/${encodeURIComponent(formId)}/questions/${encodeURIComponent(questionId)}`,
        { body },
    );
}
