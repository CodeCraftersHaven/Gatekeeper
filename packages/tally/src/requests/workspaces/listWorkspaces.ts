import { tallyRequest } from "../../http.js";
import type { TallyListWorkspacesQuery, TallyWorkspaceList } from "../../types.js";

/** GET /workspaces */
export function listWorkspaces(apiKey: string, query?: TallyListWorkspacesQuery) {
    return tallyRequest<TallyWorkspaceList>(apiKey, "GET", "/workspaces", { query });
}
