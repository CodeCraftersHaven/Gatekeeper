import { tallyRequest } from "../../http.js";

/** DELETE /workspaces/{workspaceId} */
export function deleteWorkspace(apiKey: string, workspaceId: string) {
    return tallyRequest<void>(apiKey, "DELETE", `/workspaces/${encodeURIComponent(workspaceId)}`);
}
