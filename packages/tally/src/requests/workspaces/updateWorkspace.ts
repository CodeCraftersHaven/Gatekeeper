import { tallyRequest } from "../../http.js";
import type { TallyUpdateWorkspaceBody } from "../../types.js";

/** PATCH /workspaces/{workspaceId} */
export function updateWorkspace(apiKey: string, workspaceId: string, body: TallyUpdateWorkspaceBody) {
    return tallyRequest<void>(apiKey, "PATCH", `/workspaces/${encodeURIComponent(workspaceId)}`, { body });
}
