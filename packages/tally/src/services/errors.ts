import { TallyApiError } from "../http.js";

export function describeTallyError(error: unknown): string {
    if (error instanceof TallyApiError) {
        if (error.status === 401) return "Tally rejected the saved key. Open `/tally` with a new one and save it.";
        if (error.status === 403) return "Tally refused this. It may need a paid plan or a role with more access.";
        if (error.status === 404) return "Tally couldn't find that item with this key.";
        if (error.status === 429) return "Tally's rate limit was reached. Try again in a minute.";
    }
    return error instanceof Error ? error.message : "Unknown Tally error";
}
