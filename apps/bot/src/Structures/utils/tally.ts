import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    SectionBuilder,
    TextDisplayBuilder,
    type Client,
} from "discord.js";
import type { PrismaClient } from "@gatekeeper/database";

type QaPair = {
    key: string;
    question: string;
    answer: string;
};

const POLL_INTERVAL_MS = 10_000;
const CLAIM_LEASE_MS = 2 * 60_000;

function getQaPairs(value: unknown): QaPair[] {
    if (!Array.isArray(value)) return [];

    return value.flatMap((item, index) => {
        if (typeof item !== "object" || item === null) return [];
        const pair = item as Record<string, unknown>;

        return [{
            key: typeof pair.key === "string" ? pair.key : `q_${index}`,
            question: typeof pair.question === "string" ? pair.question : `Question ${index + 1}`,
            answer: typeof pair.answer === "string" ? pair.answer : String(pair.answer ?? ""),
        }];
    });
}

function clip(value: string, limit: number): string {
    return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function getPageSize(value: number): number {
    return Math.min(3, Math.max(1, Math.floor(value) || 1));
}

export function buildTallyPaginator(
    input: {
        id: string;
        submissionId: string;
        qaJson: unknown;
        pageSize: number;
        tallyFormId: string;
    },
    requestedPage: number,
) {
    const qa = getQaPairs(input.qaJson);
    const pageSize = getPageSize(input.pageSize);
    const totalPages = Math.max(1, Math.ceil(qa.length / pageSize));
    const page = Math.min(Math.max(0, requestedPage), totalPages - 1);
    const container = new ContainerBuilder()
        .setAccentColor(0x5865f2)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## Tally form response\nForm: \`${clip(input.tallyFormId, 100)}\` • Submission: \`${clip(input.submissionId, 100)}\``,
            ),
        );

    const pagePairs = qa.slice(page * pageSize, (page + 1) * pageSize);
    if (pagePairs.length === 0) {
        container.addTextDisplayComponents(
            new TextDisplayBuilder().setContent("No question and answer fields were included."),
        );
    } else {
        for (const pair of pagePairs) {
            container.addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `### ${clip(pair.question, 500)}\n${clip(pair.answer || "_No answer provided_", 1_000)}`,
                ),
            );
        }
    }

    container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# Page ${page + 1} of ${totalPages} • ${qa.length} answers`),
    );

    const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`tally/${input.id}/previous`)
            .setLabel("Previous")
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page === 0),
        new ButtonBuilder()
            .setCustomId(`tally/${input.id}/next`)
            .setLabel("Next")
            .setStyle(ButtonStyle.Primary)
            .setDisabled(page >= totalPages - 1),
    );

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [container, controls],
        allowedMentions: { parse: [] },
        page,
    };
}

export function buildTallySetupPanel(input: { id: string; tallyFormId: string }) {
    const section = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## Tally submission checks\nForm: \`${clip(input.tallyFormId, 100)}\`\nUse the button to process responses already received by the webhook.`,
            ),
        )
        .setButtonAccessory(
            new ButtonBuilder()
                .setCustomId(`tally-refresh/${input.id}`)
                .setLabel("Refresh submissions")
                .setStyle(ButtonStyle.Primary),
        );

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [new ContainerBuilder().setAccentColor(0x5865f2).addSectionComponents(section)],
        allowedMentions: { parse: [] },
    };
}

export async function publishTallySetupPanel(
    client: Client,
    prisma: PrismaClient,
    routeId: string,
    channelId: string,
): Promise<void> {
    const route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId } });
    if (!route) throw new Error(`Tally form route ${routeId} no longer exists`);

    const channel = await client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !("send" in channel)) {
        throw new Error(`Tally setup destination ${channelId} is not a sendable text channel`);
    }

    const payload = buildTallySetupPanel(route);
    if (
        route.setupChannelId === channelId &&
        route.setupMessageId &&
        "messages" in channel
    ) {
        let existingMessage;
        try {
            existingMessage = await channel.messages.fetch(route.setupMessageId);
        } catch (error) {
            const isUnknownMessage =
                typeof error === "object" &&
                error !== null &&
                "code" in error &&
                error.code === 10008;
            if (!isUnknownMessage) throw error;
        }

        if (existingMessage) {
            await existingMessage.edit(payload);
            return;
        }
    }

    const message = await channel.send(payload);
    await prisma.tallyFormRoute.update({
        where: { id: route.id },
        data: { setupChannelId: channelId, setupMessageId: message.id },
    });
}

const activeQueueClients = new WeakSet<Client>();

export async function refreshTallySubmissionQueue(
    client: Client,
    prisma: PrismaClient,
    routeId: string,
) {
    return processTallyQueue(client, prisma, routeId);
}

async function processTallyQueue(client: Client, prisma: PrismaClient, routeId?: string) {
    const guildIds = [...client.guilds.cache.keys()];
    if (activeQueueClients.has(client) || guildIds.length === 0) return null;
    activeQueueClients.add(client);

    let delivered = 0;
    let failed = 0;

    try {
        await prisma.tallySubmission.updateMany({
            where: {
                deliveryStatus: "processing",
                deliveryStartedAt: { lt: new Date(Date.now() - CLAIM_LEASE_MS) },
                tallyFormRoute: {
                    guildId: { in: guildIds },
                    ...(routeId ? { id: routeId } : {}),
                },
            },
            data: { deliveryStatus: "pending", deliveryStartedAt: null },
        });

        const pending = await prisma.tallySubmission.findMany({
            where: {
                deliveryStatus: "pending",
                tallyFormRoute: {
                    guildId: { in: guildIds },
                    ...(routeId ? { id: routeId } : {}),
                },
            },
            include: { tallyFormRoute: true },
            orderBy: { createdAt: "asc" },
            take: 20,
        });

        for (const submission of pending) {
            const claim = await prisma.tallySubmission.updateMany({
                where: { id: submission.id, deliveryStatus: "pending" },
                data: {
                    deliveryStatus: "processing",
                    deliveryStartedAt: new Date(),
                    deliveryAttempts: { increment: 1 },
                },
            });
            if (claim.count === 0) continue;

            try {
                if (submission.discordMessageId) {
                    await prisma.tallySubmission.update({
                        where: { id: submission.id },
                        data: {
                            deliveryStatus: "delivered",
                            deliveryStartedAt: null,
                            deliveryError: null,
                        },
                    });
                    delivered += 1;
                    continue;
                }

                const defaultChannel = submission.tallyFormRoute.channelId
                    ? null
                    : await prisma.tallyGuildSettings.findUnique({
                        where: { guildId: submission.tallyFormRoute.guildId },
                        select: { defaultChannelId: true },
                    });
                const channelId =
                    submission.tallyFormRoute.channelId ??
                    defaultChannel?.defaultChannelId;
                if (!channelId) {
                    throw new Error(
                        `No destination channel is configured for Tally form ${submission.tallyFormRoute.tallyFormId}`,
                    );
                }

                const channel = await client.channels.fetch(channelId);
                if (!channel || !channel.isTextBased() || !("send" in channel)) {
                    throw new Error(`Tally destination ${channelId} is not a sendable text channel`);
                }

                const payload = buildTallyPaginator({
                    ...submission,
                    tallyFormId: submission.tallyFormRoute.tallyFormId,
                }, submission.currentPage);
                const message = await channel.send({
                    flags: payload.flags,
                    components: payload.components,
                    allowedMentions: payload.allowedMentions,
                });

                await prisma.tallySubmission.update({
                    where: { id: submission.id },
                    data: {
                        discordMessageId: message.id,
                        currentPage: payload.page,
                        deliveryStatus: "delivered",
                        deliveryStartedAt: null,
                        deliveryError: null,
                    },
                });
                delivered += 1;
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                await prisma.tallySubmission.update({
                    where: { id: submission.id },
                    data: {
                        deliveryStatus: "pending",
                        deliveryStartedAt: null,
                        deliveryError: message.slice(0, 1_000),
                    },
                });
                failed += 1;
                console.error(`[Tally] Failed to deliver submission ${submission.id}:`, error);
            }
        }

        const remaining = await prisma.tallySubmission.count({
            where: {
                deliveryStatus: "pending",
                tallyFormRoute: {
                    guildId: { in: guildIds },
                    ...(routeId ? { id: routeId } : {}),
                },
            },
        });
        return { delivered, failed, remaining };
    } finally {
        activeQueueClients.delete(client);
    }
}

export function startTallySubmissionWorker(client: Client, prisma: PrismaClient): void {
    const processQueue = async () => {
        try {
            await processTallyQueue(client, prisma);
        } catch (error) {
            console.error("[Tally] Failed to process submission queue:", error);
        }
    };

    void processQueue();
    setInterval(() => void processQueue(), POLL_INTERVAL_MS);
}
