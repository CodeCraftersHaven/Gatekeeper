import { tallyRequest } from "../../http.js";
import type { TallyUpdateFolderBody } from "../../types.js";

/** PATCH /workspaces/{workspaceId}/folders/{id} */
export function updateFolder(apiKey: string, workspaceId: string, folderId: string, body: TallyUpdateFolderBody) {
    return tallyRequest<void>(
        apiKey,
        "PATCH",
        `/workspaces/${encodeURIComponent(workspaceId)}/folders/${encodeURIComponent(folderId)}`,
        { body },
    );
}
