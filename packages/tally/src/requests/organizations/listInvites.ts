import { tallyRequest } from "../../http.js";
import type { TallyInviteList } from "../../types.js";

/** GET /organizations/{organizationId}/invites */
export function listInvites(apiKey: string, organizationId: string) {
    return tallyRequest<TallyInviteList>(
        apiKey,
        "GET",
        `/organizations/${encodeURIComponent(organizationId)}/invites`,
    );
}
