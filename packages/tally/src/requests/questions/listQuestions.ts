import { tallyRequest } from "../../http.js";
import type { TallyQuestionList } from "../../types.js";

/** GET /forms/{formId}/questions */
export function listQuestions(apiKey: string, formId: string) {
    return tallyRequest<TallyQuestionList>(apiKey, "GET", `/forms/${encodeURIComponent(formId)}/questions`);
}
