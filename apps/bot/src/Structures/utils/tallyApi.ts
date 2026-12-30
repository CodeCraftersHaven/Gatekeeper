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
    isCompleted?: boolean;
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

export async function requestTally(
    path: string,
    apiKey: string,
    method = "GET",
    body?: unknown,
): Promise<Response> {
    apiKey = apiKey.trim();
    if (!apiKey) {
        throw new Error("A Tally API key is required");
    }

    const response = await fetch(`https://api.tally.so${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${apiKey}`,
            Accept: "application/json",
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
        throw new TallyApiError(response.status);
    }

    return response;
}

async function getTally(path: string, apiKey: string): Promise<unknown> {
    const response = await requestTally(path, apiKey);
    try {
        return await response.json();
    } catch {
        throw new Error("Tally API returned invalid JSON");
    }
}

export async function listTallyWebhooks(
    apiKey: string,
    formId: string,
): Promise<{ id: string; url: string; isEnabled: boolean }[]> {
    const webhooks: { id: string; url: string; isEnabled: boolean }[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
        const query = new URLSearchParams({ formId, limit: "100", page: String(page) });
        const result = await getTally(`/webhooks?${query}`, apiKey);
        if (!isRecord(result) || !Array.isArray(result.webhooks)) {
            throw new Error("Tally API returned an invalid webhook list");
        }
        for (const item of result.webhooks) {
            if (isRecord(item) && typeof item.id === "string" && typeof item.url === "string") {
                webhooks.push({ id: item.id, url: item.url, isEnabled: item.isEnabled !== false });
            }
        }
        hasMore = result.hasMore === true;
        page += 1;
    }

    return webhooks;
}

export async function createTallyWebhook(
    apiKey: string,
    input: { formId: string; url: string; signingSecret: string },
): Promise<void> {
    await requestTally("/webhooks", apiKey, "POST", { ...input, eventTypes: ["FORM_RESPONSE"] });
}

export async function deleteTallyWebhook(apiKey: string, webhookId: string): Promise<void> {
    await requestTally(`/webhooks/${encodeURIComponent(webhookId)}`, apiKey, "DELETE");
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

        return {
            id: item.id,
            formId: item.formId,
            submittedAt: item.submittedAt,
            ...(typeof item.isCompleted === "boolean" ? { isCompleted: item.isCompleted } : {}),
            responses,
        };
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
    filter: "completed" | "partial" = "completed",
): Promise<{ questions: TallyQuestion[]; submissions: TallySubmission[] }> {
    const questions = new Map<string, TallyQuestion>();
    const submissions: TallySubmission[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
        const query = new URLSearchParams({
            filter,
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
