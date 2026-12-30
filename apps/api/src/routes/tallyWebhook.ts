import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyPluginAsync } from "fastify";
import { Prisma, prisma as defaultPrisma, type PrismaClient } from "@gatekeeper/database";

export interface TallyWebhookOptions {
    prisma?: PrismaClient;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidSignature(rawBody: Buffer, signature: unknown, secret: string): boolean {
    if (typeof signature !== "string") return false;
    const expected = Buffer.from(createHmac("sha256", secret).update(rawBody).digest("base64"));
    const actual = Buffer.from(signature);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Maps option, row and column IDs to the text the respondent saw. */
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

function mapFields(fields: unknown[]) {
    const records = fields.filter(isRecord);
    const optionKeys = records
        .filter((field) => Array.isArray(field.options))
        .map((field) => `${String(field.key)}_`);

    return records
        // Checkbox questions are followed by a redundant true/false field per option.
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

const tallyWebhookRoutes: FastifyPluginAsync<TallyWebhookOptions> = async (fastify, opts) => {
    const db = opts.prisma ?? defaultPrisma;

    fastify.post<{ Params: { routeId: string } }>(
        "/webhook/:routeId",
        { config: { rawBody: true } },
        async (request, reply) => {
            const route = await db.tallyFormRoute.findUnique({ where: { id: request.params.routeId } });
            // Success stops Tally retrying a webhook left behind by a removed form.
            if (!route) return { status: "ignored" };

            if (
                !route.webhookSecret ||
                !request.rawBody ||
                !isValidSignature(
                    Buffer.from(request.rawBody),
                    request.headers["tally-signature"],
                    route.webhookSecret,
                )
            ) {
                return reply.code(401).send({ error: "Invalid signature" });
            }

            const body = isRecord(request.body) ? request.body : {};
            if (body.eventType !== "FORM_RESPONSE") return { status: "ignored" };

            const data = isRecord(body.data) ? body.data : {};
            if (
                data.formId !== route.tallyFormId ||
                typeof data.submissionId !== "string" ||
                !data.submissionId ||
                !Array.isArray(data.fields)
            ) {
                return reply.code(400).send({ error: "Invalid form response" });
            }

            const qaJson = mapFields(data.fields);
            try {
                await db.tallySubmission.create({
                    data: {
                        tallyFormRouteId: route.id,
                        submissionId: data.submissionId,
                        qaJson,
                        pageSize: route.defaultPageSize,
                        deliveryStatus: "pending",
                    },
                });
            } catch (error) {
                if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
                    throw error;
                }
                // The bot may already hold this response as unfinished; it is complete now.
                const completed = await db.tallySubmission.updateMany({
                    where: { tallyFormRouteId: route.id, submissionId: data.submissionId, isPartial: true },
                    data: { qaJson, isPartial: false, deliveryStatus: "pending", deliveryStartedAt: null },
                });
                if (completed.count === 0) return { status: "duplicate" };
            }

            try {
                await db.$executeRaw`SELECT pg_notify('tally_submission', '')`;
            } catch (error) {
                // The response is stored, so the bot's queue poll still delivers it.
                request.log.warn({ error }, "Could not notify the bot of a Tally response");
            }

            return { status: "queued" };
        },
    );
};

export default tallyWebhookRoutes;
