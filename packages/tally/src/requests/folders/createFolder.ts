import { tallyRequest } from "../../http.js";
import type { TallyCreateFolderBody, TallyFolder } from "../../types.js";

/** POST /workspaces/{workspaceId}/folders */
export function createFolder(apiKey: string, workspaceId: string, body: TallyCreateFolderBody) {
    return tallyRequest<TallyFolder>(apiKey, "POST", `/workspaces/${encodeURIComponent(workspaceId)}/folders`, {
        body,
    });
}
