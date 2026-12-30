import crypto from "crypto";
import type { FastifyPluginAsync } from "fastify";
import { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "@gatekeeper/database";

export interface QaPair {
  key: string;
  question: string;
  answer: string;
}

export interface TallyWebhookOptions {
  prisma?: PrismaClient;
  defaultSecret?: string;
}

function verifyTallySignature(
  rawBody: Buffer,
  signature: string | undefined,
  timestamp: string | undefined,
  secret: string
): boolean {
  if (!signature || !secret) return false;

  const candidates: string[] = [];

  if (timestamp) {
    const hex = crypto
      .createHmac("sha256", secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest("hex");
    candidates.push(`sha256=${hex}`, hex);
  }

  const base64 = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("base64");
  candidates.push(base64);

  const actualBuf = Buffer.from(signature, "utf8");
  return candidates.some((expected) => {
    const expectedBuf = Buffer.from(expected, "utf8");
    return (
      actualBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(actualBuf, expectedBuf)
    );
  });
}

function formatAnswer(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(formatAnswer).join(", ");
  if (typeof value === "object") return JSON.stringify(value) ?? "";
  return String(value);
}

const tallyWebhookRoutes: FastifyPluginAsync<TallyWebhookOptions> = async (
  fastify,
  opts
) => {
  const db = opts.prisma ?? defaultPrisma;
  const defaultSecret = opts.defaultSecret ?? process.env.TALLY_WEBHOOK_SECRET ?? "";

  fastify.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (_req, body, done) => done(null, body)
  );

  // With prefix "/tally", this listens at POST /tally/webhook
  fastify.post<{ Body: Buffer }>("/webhook", async (request, reply) => {
    const rawBody = request.body;
    const sig =
      (request.headers["x-tally-signature"] as string | undefined) ??
      (request.headers["tally-signature"] as string | undefined);
    const timestamp =
      (request.headers["x-tally-timestamp"] as string | undefined) ??
      (request.headers["tally-timestamp"] as string | undefined);

    let parsed: {
      data?: {
        formId?: string;
        responseId?: string;
        submissionId?: string;
        fields?: Array<{ key?: string; label?: string; value?: unknown }>;
      };
    };

    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return reply.code(400).send({ error: "Invalid JSON" });
    }

    const tallyFormId = parsed.data?.formId;
    const submissionId = parsed.data?.responseId ?? parsed.data?.submissionId;

    if (
      typeof tallyFormId !== "string" ||
      !tallyFormId ||
      typeof submissionId !== "string" ||
      !submissionId
    ) {
      return reply.code(400).send({ error: "Missing formId or submissionId" });
    }

    const routes = await db.tallyFormRoute.findMany({
      where: { tallyFormId },
    });

    if (routes.length === 0) {
      return reply.code(202).send({ status: "unmapped" });
    }

    const verifiedRoutes = routes.filter((route) =>
      verifyTallySignature(rawBody, sig, timestamp, route.webhookSecret ?? defaultSecret)
    );
    if (verifiedRoutes.length === 0) {
      return reply.code(401).send({ error: "Invalid signature" });
    }

    const fields: unknown[] = Array.isArray(parsed.data?.fields) ? parsed.data.fields : [];
    const qa: QaPair[] = fields.flatMap((field, i) => {
      if (typeof field !== "object" || field === null) return [];
      const value = field as Record<string, unknown>;

      return [{
        key: typeof value.key === "string" ? value.key : `q_${i}`,
        question: typeof value.label === "string" ? value.label : `Question ${i + 1}`,
        answer: formatAnswer(value.value),
      }];
    });

    let queued = 0;
    for (const route of verifiedRoutes) {
      try {
        await db.tallySubmission.create({
          data: {
            tallyFormRouteId: route.id,
            submissionId,
            qaJson: qa as unknown as Prisma.InputJsonValue,
            pageSize: route.defaultPageSize,
            deliveryStatus: "pending",
          },
        });
        queued += 1;
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002"
        ) {
          continue;
        }
        throw err;
      }
    }

    return reply.code(200).send({ ok: true, queued });
  });
};

export default tallyWebhookRoutes;