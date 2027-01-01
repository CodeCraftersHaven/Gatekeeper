/**
 * Types for every Tally API request, derived from the generated `openapi.ts`.
 *
 * | Section       | Requests it covers                                                          |
 * | ------------- | --------------------------------------------------------------------------- |
 * | Users         | getMe                                                                       |
 * | Forms         | listForms, createForm, getForm, updateForm, deleteForm                      |
 * | Questions     | listQuestions, updateQuestion                                               |
 * | Blocks        | listBlocks, updateBlocks                                                    |
 * | Submissions   | listSubmissions, getSubmission, deleteSubmission                            |
 * | Analytics     | getMetrics, getVisits, getSubmissionCounts, getDimensions, getDropOff       |
 * | Workspaces    | listWorkspaces, createWorkspace, getWorkspace, update/deleteWorkspace       |
 * | Folders       | listFolders, createFolder, updateFolder, deleteFolder                       |
 * | Organizations | listOrganizationUsers, removeOrganizationUser, list/create/cancelInvite(s)  |
 * | Webhooks      | list/create/update/deleteWebhook, listWebhookEvents, retryWebhookEvent      |
 */
import type { paths } from "./openapi.js";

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

// ---------------------------------------------------------------------------
// Users
//   TallyUserInfo      the account behind an API key
//   TallyPlan          FREE | PRO | BUSINESS
// ---------------------------------------------------------------------------
export type TallyGetMeQuery = Query<"/users/me", "get">;
export type TallyUserInfo = ResponseBody<"/users/me", "get">;
export type TallyPlan = "FREE" | "PRO" | "BUSINESS";

// ---------------------------------------------------------------------------
// Forms
//   *Query / *Body     what you send
//   TallyForm*         what comes back
// ---------------------------------------------------------------------------
export type TallyListFormsQuery = Query<"/forms", "get">;
export type TallyCreateFormBody = RequestBody<"/forms", "post">;
export type TallyUpdateFormBody = RequestBody<"/forms/{formId}", "patch">;
export type TallyFormList = ResponseBody<"/forms", "get">;
export type TallyCreatedForm = ResponseBody<"/forms", "post">;
export type TallyForm = ResponseBody<"/forms/{formId}", "get">;
export type TallyUpdatedForm = ResponseBody<"/forms/{formId}", "patch">;

// ---------------------------------------------------------------------------
// Questions and blocks
//   TallyQuestionList  questions of a form (blocks are the raw form layout)
// ---------------------------------------------------------------------------
export type TallyQuestionList = ResponseBody<"/forms/{formId}/questions", "get">;
export type TallyUpdateQuestionBody = RequestBody<"/forms/{formId}/questions/{questionId}", "patch">;
export type TallyBlocks = ResponseBody<"/forms/{formId}/blocks", "get">;
export type TallyUpdateBlocksBody = RequestBody<"/forms/{formId}/blocks", "patch">;

// ---------------------------------------------------------------------------
// Submissions
//   TallySubmissionList / Detail   raw API responses
//   TallyQuestion, TallySubmission, TallyResponse
//                                  validated shapes returned by fetchTallySubmissions
// ---------------------------------------------------------------------------
export type TallyListSubmissionsQuery = Query<"/forms/{formId}/submissions", "get">;
export type TallySubmissionList = ResponseBody<"/forms/{formId}/submissions", "get">;
export type TallySubmissionDetail = ResponseBody<"/forms/{formId}/submissions/{submissionId}", "get">;

export interface TallyQuestionField {
    uuid: string;
    type: string;
    title: string;
}

export interface TallyQuestion {
    id: string;
    title: string;
    fields: TallyQuestionField[];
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

/** One question and its answer as display text. */
export type TallyQaPair = {
    key: string;
    question: string;
    answer: string;
};

// ---------------------------------------------------------------------------
// Analytics (paid plans)
//   TallyPeriod        time range accepted by every report
// ---------------------------------------------------------------------------
export type TallyPeriod = NonNullable<Query<"/forms/{formId}/analytics/metrics", "get">["period"]>;
export type TallyMetrics = ResponseBody<"/forms/{formId}/analytics/metrics", "get">;
export type TallyVisits = ResponseBody<"/forms/{formId}/analytics/visits", "get">;
export type TallySubmissionCounts = ResponseBody<"/forms/{formId}/analytics/submissions", "get">;
export type TallyDimensions = ResponseBody<"/forms/{formId}/analytics/dimensions", "get">;
export type TallyDropOff = ResponseBody<"/forms/{formId}/analytics/drop-off", "get">;

// ---------------------------------------------------------------------------
// Workspaces and folders
// ---------------------------------------------------------------------------
export type TallyListWorkspacesQuery = Query<"/workspaces", "get">;
export type TallyCreateWorkspaceBody = RequestBody<"/workspaces", "post">;
export type TallyUpdateWorkspaceBody = RequestBody<"/workspaces/{workspaceId}", "patch">;
export type TallyWorkspaceList = ResponseBody<"/workspaces", "get">;
export type TallyCreatedWorkspace = ResponseBody<"/workspaces", "post">;
export type TallyWorkspace = ResponseBody<"/workspaces/{workspaceId}", "get">;

export type TallyCreateFolderBody = RequestBody<"/workspaces/{workspaceId}/folders", "post">;
export type TallyUpdateFolderBody = RequestBody<"/workspaces/{workspaceId}/folders/{id}", "patch">;
export type TallyFolderList = ResponseBody<"/workspaces/{workspaceId}/folders", "get">;
export type TallyFolder = ResponseBody<"/workspaces/{workspaceId}/folders", "post">;

// ---------------------------------------------------------------------------
// Organizations (members and invites)
// ---------------------------------------------------------------------------
export type TallyOrganizationUsers = ResponseBody<"/organizations/{organizationId}/users", "get">;
export type TallyInviteList = ResponseBody<"/organizations/{organizationId}/invites", "get">;
export type TallyCreateInvitesBody = RequestBody<"/organizations/{organizationId}/invites", "post">;

// ---------------------------------------------------------------------------
// Webhooks
//   TallyWebhookSummary   validated shape returned by listFormWebhooks
// ---------------------------------------------------------------------------
export type TallyListWebhooksQuery = Query<"/webhooks", "get">;
export type TallyCreateWebhookBody = RequestBody<"/webhooks", "post">;
export type TallyUpdateWebhookBody = RequestBody<"/webhooks/{webhookId}", "patch">;
export type TallyListWebhookEventsQuery = Query<"/webhooks/{webhookId}/events", "get">;
export type TallyWebhookList = ResponseBody<"/webhooks", "get">;
export type TallyCreatedWebhook = ResponseBody<"/webhooks", "post">;
export type TallyWebhookEventList = ResponseBody<"/webhooks/{webhookId}/events", "get">;

export interface TallyWebhookSummary {
    id: string;
    url: string;
    isEnabled: boolean;
}

// ---------------------------------------------------------------------------
// Changelog
// ---------------------------------------------------------------------------
export interface TallyUpdate {
    key: string;
    title: string;
    link: string;
    text: string;
}
