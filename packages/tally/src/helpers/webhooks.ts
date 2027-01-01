import { createHmac, timingSafeEqual } from "node:crypto";
import { listWebhooks } from "../requests/webhooks/listWebhooks.js";
import type { TallyQaPair, TallyWebhookSummary } from "../types.js";

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** All webhooks on a form, across every page. */
export async function listFormWebhooks(apiKey: string, formId: string): Promise<TallyWebhookSummary[]> {
    const webhooks: TallyWebhookSummary[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore) {
        const result: unknown = await listWebhooks(apiKey, { formId, limit: 100, page });
        if (!isRecord(result) || !Array.isArray(result.webhooks)) {
            throw new Error("Tally API returned an invalid webhook list");
        }
        for (const item of result.webhooks) {
            if (isRecord(item) && typeof item.id === "string" && typeof item.url === "string") {
                webhooks.push({ id: item.id, url: item.url, isEnabled: item.isEnabled !== false });
            }
        }
        hasMore = result.hasMore === true;
        page += 1;
    }

    return webhooks;
}

/** Returns null when the API address isn't reachable by Tally. */
export function tallyWebhookUrl(routeId: string, apiBaseUrl: string): string | null {
    const url = new URL(`${apiBaseUrl.replace(/\/+$/, "")}/tally/webhook/${encodeURIComponent(routeId)}`);
    const isLocal = /^(localhost|127\..*|0\.0\.0\.0|\[::1\]|host\.docker\.internal)$/.test(url.hostname);
    return isLocal ? null : url.toString();
}

/** Checks the `tally-signature` header against the exact bytes received. */
export function isValidTallySignature(rawBody: Buffer, signature: unknown, secret: string): boolean {
    if (typeof signature !== "string") return false;
    const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
    const actual = Buffer.from(signature);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function textById(items: unknown): Map<unknown, string> {
    return new Map(
        (Array.isArray(items) ? items : []).flatMap((item): [unknown, string][] =>
            isRecord(item) && typeof item.text === "string" ? [[item.id, item.text]] : [],
        ),
    );
}

function formatValue(value: unknown, options: Map<unknown, string>): string {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) return value.map((item) => formatValue(item, options)).join(", ");
    if (isRecord(value)) {
        return typeof value.url === "string"
            ? `[${String(value.name ?? "File")}](${value.url})`
            : JSON.stringify(value);
    }
    return options.get(value) ?? String(value);
}

/** Turns the `data.fields` of a FORM_RESPONSE webhook into question/answer pairs. */
export function mapTallyWebhookFields(fields: unknown[]): TallyQaPair[] {
    const records = fields.filter(isRecord);
    const optionKeys = records
        .filter((field) => Array.isArray(field.options))
        .map((field) => `${String(field.key)}_`);

    return records
        .filter((field) =>
            !(typeof field.value === "boolean" && optionKeys.some((key) => String(field.key).startsWith(key))),
        )
        .map((field, index) => {
            let answer: string;
            if (field.type === "MATRIX" && isRecord(field.value)) {
                const rows = textById(field.rows);
                const columns = textById(field.columns);
                answer = Object.entries(field.value)
                    .map(([row, value]) => `${rows.get(row) ?? row}: ${formatValue(value, columns) || "_No answer_"}`)
                    .join("\n");
            } else {
                answer = formatValue(field.value, textById(field.options));
            }

            return {
                key: typeof field.key === "string" ? field.key : `q_${index}`,
                question: typeof field.label === "string" && field.label ? field.label : `Question ${index + 1}`,
                answer,
            };
        });
}
