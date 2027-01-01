import { tallyRequest } from "../../http.js";

/** DELETE /organizations/{organizationId}/users/{userId} */
export function removeOrganizationUser(apiKey: string, organizationId: string, userId: string) {
    return tallyRequest<void>(
        apiKey,
        "DELETE",
        `/organizations/${encodeURIComponent(organizationId)}/users/${encodeURIComponent(userId)}`,
    );
}
