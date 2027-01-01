/**
 * Types for every Tally API request. Responses are written out in full in the
 * generated `responses.ts`; queries and bodies come from `openapi.ts`.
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

export type * from "./responses.js";

type Operation<P extends keyof paths, M extends keyof paths[P]> = NonNullable<paths[P][M]>;

type RequestBody<P extends keyof paths, M extends keyof paths[P]> =
    Operation<P, M> extends { requestBody?: { content: { "application/json": infer B } } } ? B : never;

type Query<P extends keyof paths, M extends keyof paths[P]> =
    Operation<P, M> extends { parameters: { query?: infer Q } } ? NonNullable<Q> : never;

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------
export type TallyGetMeQuery = Query<"/users/me", "get">;

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------
export type TallyListFormsQuery = Query<"/forms", "get">;
export type TallyCreateFormBody = RequestBody<"/forms", "post">;
export type TallyUpdateFormBody = RequestBody<"/forms/{formId}", "patch">;

// ---------------------------------------------------------------------------
// Questions and blocks
// ---------------------------------------------------------------------------
export type TallyUpdateQuestionBody = RequestBody<"/forms/{formId}/questions/{questionId}", "patch">;
export type TallyUpdateBlocksBody = RequestBody<"/forms/{formId}/blocks", "patch">;

// ---------------------------------------------------------------------------
// Submissions
// ---------------------------------------------------------------------------
export type TallyListSubmissionsQuery = Query<"/forms/{formId}/submissions", "get">;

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

// ---------------------------------------------------------------------------
// Workspaces and folders
// ---------------------------------------------------------------------------
export type TallyListWorkspacesQuery = Query<"/workspaces", "get">;
export type TallyCreateWorkspaceBody = RequestBody<"/workspaces", "post">;
export type TallyUpdateWorkspaceBody = RequestBody<"/workspaces/{workspaceId}", "patch">;
export type TallyCreateFolderBody = RequestBody<"/workspaces/{workspaceId}/folders", "post">;
export type TallyUpdateFolderBody = RequestBody<"/workspaces/{workspaceId}/folders/{id}", "patch">;

// ---------------------------------------------------------------------------
// Organizations (members and invites)
// ---------------------------------------------------------------------------
export type TallyCreateInvitesBody = RequestBody<"/organizations/{organizationId}/invites", "post">;

// ---------------------------------------------------------------------------
// Webhooks
//   TallyWebhookSummary   validated shape returned by listFormWebhooks
// ---------------------------------------------------------------------------
export type TallyListWebhooksQuery = Query<"/webhooks", "get">;
export type TallyCreateWebhookBody = RequestBody<"/webhooks", "post">;
export type TallyUpdateWebhookBody = RequestBody<"/webhooks/{webhookId}", "patch">;
export type TallyListWebhookEventsQuery = Query<"/webhooks/{webhookId}/events", "get">;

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
