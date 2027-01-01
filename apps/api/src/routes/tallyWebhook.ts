import type { FastifyPluginAsync } from "fastify";
import { receiveTallyWebhook } from "@gatekeeper/tally-api";

const tallyWebhookRoutes: FastifyPluginAsync = async (fastify) => {
    fastify.post<{ Params: { routeId: string } }>(
        "/webhook/:routeId",
        { config: { rawBody: true } },
        async (request, reply) => {
            const result = await receiveTallyWebhook({
                routeId: request.params.routeId,
                rawBody: request.rawBody,
                signature: request.headers["tally-signature"],
                body: request.body,
            });

            if ("error" in result) return reply.code(result.code).send({ error: result.error });
            if (result.notifyError) {
                request.log.warn({ error: result.notifyError }, "Could not notify the bot of a Tally response");
            }
            return { status: result.status };
        },
    );
};

export default tallyWebhookRoutes;
