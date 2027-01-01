import { tallyRequest } from "../../http.js";

/** DELETE /workspaces/{workspaceId}/folders/{id} */
export function deleteFolder(apiKey: string, workspaceId: string, folderId: string) {
    return tallyRequest<void>(
        apiKey,
        "DELETE",
        `/workspaces/${encodeURIComponent(workspaceId)}/folders/${encodeURIComponent(folderId)}`,
    );
}
