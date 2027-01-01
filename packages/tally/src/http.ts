const API_URL = "https://api.tally.so";

export class TallyApiError extends Error {
    constructor(readonly status: number) {
        super(`Tally API request failed with status ${status}`);
        this.name = "TallyApiError";
    }
}

export function isTallyUnauthorizedError(error: unknown): boolean {
    return error instanceof TallyApiError && error.status === 401;
}

function withQuery(path: string, query: object = {}): string {
    const search = new URLSearchParams(
        Object.entries(query).flatMap(([key, value]) =>
            (Array.isArray(value) ? value : [value])
                .filter((item) => item !== undefined)
                .map((item) => [key, String(item)]),
        ),
    ).toString();
    return search ? `${path}?${search}` : path;
}

/** Shared by every file in `requests/`. Empty responses resolve to `undefined`. */
export async function tallyRequest<T>(
    apiKey: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    { query, body }: { query?: object | undefined; body?: unknown } = {},
): Promise<T> {
    const key = apiKey.trim();
    if (!key) {
        throw new Error("A Tally API key is required");
    }

    const response = await fetch(`${API_URL}${withQuery(path, query)}`, {
        method,
        headers: {
            Authorization: `Bearer ${key}`,
            Accept: "application/json",
            ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
        throw new TallyApiError(response.status);
    }

    const text = await response.text();
    if (!text) return undefined as T;
    try {
        return JSON.parse(text) as T;
    } catch {
        throw new Error("Tally API returned invalid JSON");
    }
}
