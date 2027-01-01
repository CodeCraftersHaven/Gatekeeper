import type { TallyQaPair, TallyQuestion, TallySubmission } from "../types.js";

/** Reads question/answer pairs back from stored JSON. */
export function getQaPairs(value: unknown): TallyQaPair[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item, index) => {
        if (typeof item !== "object" || item === null) return [];
        const pair = item as Record<string, unknown>;

        return [{
            key: typeof pair.key === "string" ? pair.key : `q_${index}`,
            question: typeof pair.question === "string" ? pair.question : `Question ${index + 1}`,
            answer: typeof pair.answer === "string" ? pair.answer : String(pair.answer ?? ""),
        }];
    });
}

export function formatTallyAnswer(value: unknown, question?: TallyQuestion): string {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) {
        const columns = new Map(
            question?.fields
                .filter((field) => field.type === "MATRIX_COLUMN")
                .map((field) => [field.uuid, field.title]),
        );
        return value
            .map((item) =>
                typeof item === "string"
                    ? columns.get(item) ?? item
                    : formatTallyAnswer(item, question),
            )
            .join(", ");
    }
    if (typeof value === "object") {
        const rows = new Map(
            question?.fields
                .filter((field) => field.type === "MATRIX_ROW")
                .map((field) => [field.uuid, field.title]),
        );
        if (rows.size > 0) {
            return Object.entries(value)
                .map(([rowId, answer]) =>
                    `${rows.get(rowId) ?? rowId}: ${formatTallyAnswer(answer, question) || "_No answer_"}`,
                )
                .join("\n");
        }
        return JSON.stringify(value) ?? "";
    }
    return String(value);
}

/** Pairs a submission from the API with its question titles. */
export function mapTallyAnswers(submission: TallySubmission, questions: TallyQuestion[]): TallyQaPair[] {
    const questionById = new Map(questions.map((question) => [question.id, question]));
    return submission.responses.map((response, index) => {
        const question = questionById.get(response.questionId);
        const hasMatrixRows = question?.fields.some((field) => field.type === "MATRIX_ROW");
        return {
            key: response.questionId,
            question: question?.title ?? `Question ${index + 1}`,
            answer: hasMatrixRows
                ? formatTallyAnswer(response.answer, question)
                : response.formattedAnswer ?? formatTallyAnswer(response.answer, question),
        };
    });
}
