import { listSubmissions } from "../requests/submissions/listSubmissions.js";
import type {
    TallyQuestion,
    TallyQuestionField,
    TallyResponse,
    TallySubmission,
} from "../types.js";

interface SubmissionsPage {
    questions: TallyQuestion[];
    submissions: TallySubmission[];
    hasMore: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function parseSubmissionsPage(value: unknown): SubmissionsPage {
    if (!isRecord(value) || !Array.isArray(value.questions) || !Array.isArray(value.submissions)) {
        throw new Error("Tally API returned an invalid submissions page");
    }

    const questions = value.questions.flatMap((item) => {
        if (
            !isRecord(item) ||
            typeof item.id !== "string" ||
            typeof item.title !== "string"
        ) {
            return [];
        }
        const fields = Array.isArray(item.fields)
            ? item.fields.flatMap((field): TallyQuestionField[] => {
                if (
                    !isRecord(field) ||
                    typeof field.uuid !== "string" ||
                    typeof field.type !== "string" ||
                    typeof field.title !== "string"
                ) {
                    return [];
                }
                return [field as unknown as TallyQuestionField];
            })
            : [];
        return [{ ...item, fields } as unknown as TallyQuestion];
    });

    const submissions = value.submissions.map((item): TallySubmission => {
        if (
            !isRecord(item) ||
            typeof item.id !== "string" ||
            typeof item.formId !== "string" ||
            typeof item.submittedAt !== "string"
        ) {
            throw new Error("Tally API returned an invalid submission record");
        }

        const responses = Array.isArray(item.responses)
            ? item.responses.map((response): TallyResponse => {
                if (!isRecord(response) || typeof response.questionId !== "string") {
                    throw new Error("Tally API returned an invalid submission response");
                }

                return response as unknown as TallyResponse;
            })
            : [];

        return { ...item, responses } as unknown as TallySubmission;
    });

    if (typeof value.hasMore !== "boolean") {
        throw new Error("Tally API returned an invalid pagination status");
    }

    return { questions, submissions, hasMore: value.hasMore };
}

/** Every page of a form's submissions between two dates, validated. */
export async function fetchTallySubmissions(
    apiKey: string,
    formId: string,
    startDate: Date,
    endDate: Date,
    filter: "completed" | "partial" = "completed",
): Promise<{ questions: TallyQuestion[]; submissions: TallySubmission[] }> {
    const questions = new Map<string, TallyQuestion>();
    const submissions: TallySubmission[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
        const response = parseSubmissionsPage(
            await listSubmissions(apiKey, formId, {
                filter,
                limit: 500,
                page,
                startDate: startDate.toISOString(),
                endDate: endDate.toISOString(),
            }),
        );

        for (const question of response.questions) {
            questions.set(question.id, question);
        }
        submissions.push(...response.submissions);
        hasMore = response.hasMore;
        page += 1;
    }

    return { questions: [...questions.values()], submissions };
}
