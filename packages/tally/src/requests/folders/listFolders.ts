import { tallyRequest } from "../../http.js";
import type { TallyFolderList } from "../../types.js";

/** GET /workspaces/{workspaceId}/folders */
export function listFolders(apiKey: string, workspaceId: string) {
    return tallyRequest<TallyFolderList>(apiKey, "GET", `/workspaces/${encodeURIComponent(workspaceId)}/folders`);
}
