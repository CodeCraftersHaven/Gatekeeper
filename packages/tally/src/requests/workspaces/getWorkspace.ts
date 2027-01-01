import { tallyRequest } from "../../http.js";
import type { TallyWorkspace } from "../../types.js";

/** GET /workspaces/{workspaceId} */
export function getWorkspace(apiKey: string, workspaceId: string) {
    return tallyRequest<TallyWorkspace>(apiKey, "GET", `/workspaces/${encodeURIComponent(workspaceId)}`);
}
