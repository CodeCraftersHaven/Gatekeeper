import { tallyRequest } from "../../http.js";
import type { TallyGetMeQuery, TallyUserInfo } from "../../types.js";

/** GET /users/me */
export function getMe(apiKey: string, query?: TallyGetMeQuery) {
    return tallyRequest<TallyUserInfo>(apiKey, "GET", "/users/me", { query });
}
