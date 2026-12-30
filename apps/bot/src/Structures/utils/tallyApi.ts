export interface TallyQuestion {
    id: string;
    title: string;
    fields: TallyQuestionField[];
}

export interface TallyQuestionField {
    uuid: string;
    type: string;
    title: string;
}

export interface TallyResponse {
    questionId: string;
    answer: unknown;
    formattedAnswer?: string;
}

export interface TallySubmission {
    id: string;
    formId: string;
    submittedAt: string;
    responses: TallyResponse[];
}

interface TallySubmissionsPage {
    questions: TallyQuestion[];
    submissions: TallySubmission[];
    hasMore: boolean;
}

export class TallyApiError extends Error {
    constructor(readonly status: number) {
        super(`Tally API request failed with status ${status}`);
        this.name = "TallyApiError";
    }
}

export function isTallyUnauthorizedError(error: unknown): boolean {
    return error instanceof TallyApiError && error.status === 401;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

async function getTally(path: string, apiKey: string): Promise<unknown> {
    apiKey = apiKey.trim();
    if (!apiKey) {
        throw new Error("A Tally API key is required");
    }

    const response = await fetch(`https://api.tally.so${path}`, {
        headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
        throw new TallyApiError(response.status);
    }

    try {
        return await response.json();
    } catch {
        throw new Error("Tally API returned invalid JSON");
    }
}

export async function verifyTallyApiKey(apiKey: string): Promise<void> {
    await getTally("/forms?limit=1", apiKey);
}

export async function fetchTallyFormDetails(
    apiKey: string,
    formId: string,
): Promise<{ id: string; name: string }> {
    const result = await getTally(`/forms/${encodeURIComponent(formId)}`, apiKey);
    if (
        !isRecord(result) ||
        typeof result.id !== "string" ||
        result.id !== formId ||
        typeof result.name !== "string"
    ) {
        throw new Error("Tally API returned an invalid form record");
    }

    return { id: result.id, name: result.name };
}

function parseSubmissionsPage(value: unknown): TallySubmissionsPage {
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
                return [{ uuid: field.uuid, type: field.type, title: field.title }];
            })
            : [];
        return [{ id: item.id, title: item.title, fields }];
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

                return {
                    questionId: response.questionId,
                    answer: response.answer,
                    ...(typeof response.formattedAnswer === "string"
                        ? { formattedAnswer: response.formattedAnswer }
                        : {}),
                };
            })
            : [];

        return { id: item.id, formId: item.formId, submittedAt: item.submittedAt, responses };
    });

    if (typeof value.hasMore !== "boolean") {
        throw new Error("Tally API returned an invalid pagination status");
    }

    return { questions, submissions, hasMore: value.hasMore };
}

export async function fetchTallySubmissions(
    apiKey: string,
    formId: string,
    startDate: Date,
    endDate: Date,
): Promise<{ questions: TallyQuestion[]; submissions: TallySubmission[] }> {
    const questions = new Map<string, TallyQuestion>();
    const submissions: TallySubmission[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
        const query = new URLSearchParams({
            filter: "completed",
            limit: "500",
            page: String(page),
            startDate: startDate.toISOString(),
            endDate: endDate.toISOString(),
        });
        const response = parseSubmissionsPage(
            await getTally(`/forms/${encodeURIComponent(formId)}/submissions?${query}`, apiKey),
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
