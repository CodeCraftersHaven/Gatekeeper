import { tallyRequest } from "../../http.js";

/** DELETE /organizations/{organizationId}/invites/{inviteId} */
export function cancelInvite(apiKey: string, organizationId: string, inviteId: string) {
    return tallyRequest<void>(
        apiKey,
        "DELETE",
        `/organizations/${encodeURIComponent(organizationId)}/invites/${encodeURIComponent(inviteId)}`,
    );
}
