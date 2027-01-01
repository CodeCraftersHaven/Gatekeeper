import { tallyRequest } from "../../http.js";
import type { TallyOrganizationUsers } from "../../types.js";

/** GET /organizations/{organizationId}/users */
export function listOrganizationUsers(apiKey: string, organizationId: string) {
    return tallyRequest<TallyOrganizationUsers>(
        apiKey,
        "GET",
        `/organizations/${encodeURIComponent(organizationId)}/users`,
    );
}
