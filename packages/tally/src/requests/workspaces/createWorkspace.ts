import { tallyRequest } from "../../http.js";
import type { TallyCreatedWorkspace, TallyCreateWorkspaceBody } from "../../types.js";

/** POST /workspaces */
export function createWorkspace(apiKey: string, body: TallyCreateWorkspaceBody) {
    return tallyRequest<TallyCreatedWorkspace>(apiKey, "POST", "/workspaces", { body });
}
