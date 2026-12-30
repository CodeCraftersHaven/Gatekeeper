import type { paths } from "./tallyOpenApi.js";
import { requestTally } from "./tallyApi.js";

// Regenerate tallyOpenApi.ts from https://developers.tally.so/api-reference/openapi.json with openapi-typescript.

type Operation<P extends keyof paths, M extends keyof paths[P]> = NonNullable<paths[P][M]>;

type ResponseBody<P extends keyof paths, M extends keyof paths[P]> =
    Operation<P, M> extends { responses: infer R }
        ? R extends { 200: { content: { "application/json": infer B } } } ? B
        : R extends { 201: { content: { "application/json": infer B } } } ? B
        : void
        : never;

type RequestBody<P extends keyof paths, M extends keyof paths[P]> =
    Operation<P, M> extends { requestBody?: { content: { "application/json": infer B } } } ? B : never;

type Query<P extends keyof paths, M extends keyof paths[P]> =
    Operation<P, M> extends { parameters: { query?: infer Q } } ? NonNullable<Q> : never;

export type TallyUserInfo = ResponseBody<"/users/me", "get">;
export type TallyPlan = "FREE" | "PRO" | "BUSINESS";
export type TallyPeriod = NonNullable<Query<"/forms/{formId}/analytics/metrics", "get">["period"]>;

export type TallyFormList = ResponseBody<"/forms", "get">;
export type TallyCreatedForm = ResponseBody<"/forms", "post">;
export type TallyForm = ResponseBody<"/forms/{formId}", "get">;
export type TallyUpdatedForm = ResponseBody<"/forms/{formId}", "patch">;
export type TallyQuestionList = ResponseBody<"/forms/{formId}/questions", "get">;
export type TallyBlocks = ResponseBody<"/forms/{formId}/blocks", "get">;
export type TallySubmissionList = ResponseBody<"/forms/{formId}/submissions", "get">;
export type TallySubmissionDetail = ResponseBody<"/forms/{formId}/submissions/{submissionId}", "get">;

export type TallyMetrics = ResponseBody<"/forms/{formId}/analytics/metrics", "get">;
export type TallyVisits = ResponseBody<"/forms/{formId}/analytics/visits", "get">;
export type TallySubmissionCounts = ResponseBody<"/forms/{formId}/analytics/submissions", "get">;
export type TallyDimensions = ResponseBody<"/forms/{formId}/analytics/dimensions", "get">;
export type TallyDropOff = ResponseBody<"/forms/{formId}/analytics/drop-off", "get">;

export type TallyWorkspaceList = ResponseBody<"/workspaces", "get">;
export type TallyWorkspace = ResponseBody<"/workspaces/{workspaceId}", "get">;
export type TallyFolderList = ResponseBody<"/workspaces/{workspaceId}/folders", "get">;
export type TallyFolder = ResponseBody<"/workspaces/{workspaceId}/folders", "post">;

export type TallyOrganizationUsers = ResponseBody<"/organizations/{organizationId}/users", "get">;
export type TallyInviteList = ResponseBody<"/organizations/{organizationId}/invites", "get">;

export type TallyWebhookList = ResponseBody<"/webhooks", "get">;
export type TallyCreatedWebhook = ResponseBody<"/webhooks", "post">;
export type TallyWebhookEventList = ResponseBody<"/webhooks/{webhookId}/events", "get">;

function withQuery(path: string, query?: Record<string, string | number | undefined>): string {
    const search = new URLSearchParams(
        Object.entries(query ?? {}).flatMap(([key, value]) => value === undefined ? [] : [[key, String(value)]]),
    ).toString();
    return search ? `${path}?${search}` : path;
}

export function createTallyClient(apiKey: string) {
    async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
        const response = await requestTally(path, apiKey, method, body);
        const text = await response.text();
        return (text ? JSON.parse(text) : undefined) as T;
    }

    const id = encodeURIComponent;
    const form = (formId: string) => `/forms/${id(formId)}`;
    const workspace = (workspaceId: string) => `/workspaces/${id(workspaceId)}`;
    const organization = (organizationId: string) => `/organizations/${id(organizationId)}`;
    const analytics = <T>(formId: string, report: string, period?: TallyPeriod) =>
        call<T>("GET", withQuery(`${form(formId)}/analytics/${report}`, { period }));

    return {
        getMe: () => call<TallyUserInfo>("GET", "/users/me"),

        listForms: (query?: Query<"/forms", "get">) =>
            call<TallyFormList>("GET", withQuery("/forms", query as Record<string, number>)),
        createForm: (body: RequestBody<"/forms", "post">) => call<TallyCreatedForm>("POST", "/forms", body),
        getForm: (formId: string) => call<TallyForm>("GET", form(formId)),
        updateForm: (formId: string, body: RequestBody<"/forms/{formId}", "patch">) =>
            call<TallyUpdatedForm>("PATCH", form(formId), body),
        deleteForm: (formId: string) => call<void>("DELETE", form(formId)),
        listQuestions: (formId: string) => call<TallyQuestionList>("GET", `${form(formId)}/questions`),
        updateQuestion: (
            formId: string,
            questionId: string,
            body: RequestBody<"/forms/{formId}/questions/{questionId}", "patch">,
        ) => call<void>("PATCH", `${form(formId)}/questions/${id(questionId)}`, body),
        listBlocks: (formId: string) => call<TallyBlocks>("GET", `${form(formId)}/blocks`),
        updateBlocks: (formId: string, body: RequestBody<"/forms/{formId}/blocks", "patch">) =>
            call<void>("PATCH", `${form(formId)}/blocks`, body),

        listSubmissions: (formId: string, query?: Query<"/forms/{formId}/submissions", "get">) =>
            call<TallySubmissionList>("GET", withQuery(`${form(formId)}/submissions`, query as Record<string, string>)),
        getSubmission: (formId: string, submissionId: string) =>
            call<TallySubmissionDetail>("GET", `${form(formId)}/submissions/${id(submissionId)}`),
        deleteSubmission: (formId: string, submissionId: string) =>
            call<void>("DELETE", `${form(formId)}/submissions/${id(submissionId)}`),

        getMetrics: (formId: string, period?: TallyPeriod) => analytics<TallyMetrics>(formId, "metrics", period),
        getVisits: (formId: string, period?: TallyPeriod) => analytics<TallyVisits>(formId, "visits", period),
        getSubmissionCounts: (formId: string, period?: TallyPeriod) =>
            analytics<TallySubmissionCounts>(formId, "submissions", period),
        getDimensions: (formId: string, period?: TallyPeriod) =>
            analytics<TallyDimensions>(formId, "dimensions", period),
        getDropOff: (formId: string, period?: TallyPeriod) => analytics<TallyDropOff>(formId, "drop-off", period),

        listWorkspaces: (query?: Query<"/workspaces", "get">) =>
            call<TallyWorkspaceList>("GET", withQuery("/workspaces", query as Record<string, number>)),
        createWorkspace: (body: RequestBody<"/workspaces", "post">) =>
            call<TallyWorkspace>("POST", "/workspaces", body),
        getWorkspace: (workspaceId: string) => call<TallyWorkspace>("GET", workspace(workspaceId)),
        updateWorkspace: (workspaceId: string, body: RequestBody<"/workspaces/{workspaceId}", "patch">) =>
            call<void>("PATCH", workspace(workspaceId), body),
        deleteWorkspace: (workspaceId: string) => call<void>("DELETE", workspace(workspaceId)),

        listFolders: (workspaceId: string) => call<TallyFolderList>("GET", `${workspace(workspaceId)}/folders`),
        createFolder: (workspaceId: string, body: RequestBody<"/workspaces/{workspaceId}/folders", "post">) =>
            call<TallyFolder>("POST", `${workspace(workspaceId)}/folders`, body),
        updateFolder: (
            workspaceId: string,
            folderId: string,
            body: RequestBody<"/workspaces/{workspaceId}/folders/{id}", "patch">,
        ) => call<void>("PATCH", `${workspace(workspaceId)}/folders/${id(folderId)}`, body),
        deleteFolder: (workspaceId: string, folderId: string) =>
            call<void>("DELETE", `${workspace(workspaceId)}/folders/${id(folderId)}`),

        listOrganizationUsers: (organizationId: string) =>
            call<TallyOrganizationUsers>("GET", `${organization(organizationId)}/users`),
        removeOrganizationUser: (organizationId: string, userId: string) =>
            call<void>("DELETE", `${organization(organizationId)}/users/${id(userId)}`),
        listInvites: (organizationId: string) =>
            call<TallyInviteList>("GET", `${organization(organizationId)}/invites`),
        createInvites: (
            organizationId: string,
            body: RequestBody<"/organizations/{organizationId}/invites", "post">,
        ) => call<void>("POST", `${organization(organizationId)}/invites`, body),
        cancelInvite: (organizationId: string, inviteId: string) =>
            call<void>("DELETE", `${organization(organizationId)}/invites/${id(inviteId)}`),

        listWebhooks: (query?: Query<"/webhooks", "get">) =>
            call<TallyWebhookList>("GET", withQuery("/webhooks", query as Record<string, string>)),
        createWebhook: (body: RequestBody<"/webhooks", "post">) =>
            call<TallyCreatedWebhook>("POST", "/webhooks", body),
        updateWebhook: (webhookId: string, body: RequestBody<"/webhooks/{webhookId}", "patch">) =>
            call<void>("PATCH", `/webhooks/${id(webhookId)}`, body),
        deleteWebhook: (webhookId: string) => call<void>("DELETE", `/webhooks/${id(webhookId)}`),
        listWebhookEvents: (webhookId: string, query?: Query<"/webhooks/{webhookId}/events", "get">) =>
            call<TallyWebhookEventList>(
                "GET",
                withQuery(`/webhooks/${id(webhookId)}/events`, query as Record<string, number>),
            ),
        retryWebhookEvent: (webhookId: string, eventId: string) =>
            call<void>("POST", `/webhooks/${id(webhookId)}/events/${id(eventId)}`),
    };
}

export type TallyClient = ReturnType<typeof createTallyClient>;

export async function fetchTallyPlan(apiKey: string): Promise<TallyPlan> {
    const plan: unknown = (await createTallyClient(apiKey).getMe()).subscriptionPlan;
    return plan === "PRO" || plan === "BUSINESS" ? plan : "FREE";
}
