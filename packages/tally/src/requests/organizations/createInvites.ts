import { tallyRequest } from "../../http.js";
import type { TallyCreateInvitesBody } from "../../types.js";

/** POST /organizations/{organizationId}/invites */
export function createInvites(apiKey: string, organizationId: string, body: TallyCreateInvitesBody) {
    return tallyRequest<void>(apiKey, "POST", `/organizations/${encodeURIComponent(organizationId)}/invites`, {
        body,
    });
}
