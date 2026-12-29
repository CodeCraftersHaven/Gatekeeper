import type { FastifyInstance } from "fastify";
import type { ContainerBlock } from "@gatekeeper/types";

interface CreateContainerRequest {
    name: string;
    content: {
        title?: string;
        description?: string;
        color?: string;
        image?: string;
        gallery?: string[];
        fields?: Array<{ name: string; value: string; inline?: boolean }>;
        footer?: string;
        author?: string;
        blocks?: ContainerBlock[];
    };
}

interface UpdateContainerRequest {
    name?: string;
    content?: CreateContainerRequest["content"];
}

export default async function containerRoutes(fastify: FastifyInstance) {
    // Get all containers for a guild
    fastify.get<{ Params: { guildId: string } }>(
        "/:guildId/containers",
        async (request, reply) => {
            const { guildId } = request.params;

            try {
                const containers = await fastify.prisma.containerTemplate.findMany({
                    where: { guildId },
                    orderBy: { createdAt: "desc" },
                });

                reply.send(containers);
            } catch (error) {
                fastify.log.error(error);
                reply.status(500).send({ error: "Failed to fetch containers" });
            }
        },
    );

    // Get a specific container
    fastify.get<{ Params: { guildId: string; containerId: string } }>(
        "/:guildId/containers/:containerId",
        async (request, reply) => {
            const { guildId, containerId } = request.params;

            try {
                const container = await fastify.prisma.containerTemplate.findFirst({
                    where: {
                        id: containerId,
                        guildId,
                    },
                });

                if (!container) {
                    return reply.status(404).send({ error: "Container not found" });
                }

                reply.send({
                    ...container,
                    content: JSON.parse(container.content),
                });
            } catch (error) {
                fastify.log.error(error);
                reply.status(500).send({ error: "Failed to fetch container" });
            }
        },
    );

    // Create a new container
    fastify.post<{ Params: { guildId: string }; Body: CreateContainerRequest }>(
        "/:guildId/containers",
        async (request, reply) => {
            const { guildId } = request.params;
            const { name, content } = request.body;

            if (!request.user) {
                return reply.status(401).send({ error: "Unauthorized" });
            }

            if (!name || !content) {
                return reply.status(400).send({ error: "Name and content are required" });
            }

            try {
                const container = await fastify.prisma.containerTemplate.create({
                    data: {
                        guildId,
                        name,
                        content: JSON.stringify(content),
                        createdBy: request.user.id,
                    },
                });

                reply.status(201).send({
                    ...container,
                    content: JSON.parse(container.content),
                });
            } catch (error: unknown) {
                const err = error as any;
                if (err?.code === "P2002") {
                    return reply.status(409).send({
                        error: `Container with name "${name}" already exists in this guild`,
                    });
                }

                fastify.log.error(error);
                reply.status(500).send({ error: "Failed to create container" });
            }
        },
    );

    // Update a container
    fastify.patch<{
        Params: { guildId: string; containerId: string };
        Body: UpdateContainerRequest;
    }>("/:guildId/containers/:containerId", async (request, reply) => {
        const { guildId, containerId } = request.params;
        const { name, content } = request.body;

        if (!request.user) {
            return reply.status(401).send({ error: "Unauthorized" });
        }

        try {
            const existingContainer = await fastify.prisma.containerTemplate.findFirst({
                where: {
                    id: containerId,
                    guildId,
                },
            });

            if (!existingContainer) {
                return reply.status(404).send({ error: "Container not found" });
            }

            const updated = await fastify.prisma.containerTemplate.update({
                where: { id: containerId },
                data: {
                    name: name || existingContainer.name,
                    content: content ? JSON.stringify(content) : existingContainer.content,
                    updatedAt: new Date(),
                },
            });

            reply.send({
                ...updated,
                content: JSON.parse(updated.content),
            });
        } catch (error: unknown) {
            const err = error as any;
            if (err?.code === "P2002") {
                return reply.status(409).send({
                    error: `Container with name "${name}" already exists in this guild`,
                });
            }

            fastify.log.error(error);
            reply.status(500).send({ error: "Failed to update container" });
        }
    });

    // Delete a container
    fastify.delete<{ Params: { guildId: string; containerId: string } }>(
        "/:guildId/containers/:containerId",
        async (request, reply) => {
            const { guildId, containerId } = request.params;

            if (!request.user) {
                return reply.status(401).send({ error: "Unauthorized" });
            }

            try {
                const container = await fastify.prisma.containerTemplate.findFirst({
                    where: {
                        id: containerId,
                        guildId,
                    },
                });

                if (!container) {
                    return reply.status(404).send({ error: "Container not found" });
                }

                await fastify.prisma.containerTemplate.delete({
                    where: { id: containerId },
                });

                reply.status(204).send();
            } catch (error) {
                fastify.log.error(error);
                reply.status(500).send({ error: "Failed to delete container" });
            }
        },
    );
}
