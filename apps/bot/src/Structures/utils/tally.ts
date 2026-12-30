import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    PermissionFlagsBits,
    SectionBuilder,
    TextDisplayBuilder,
    type Client,
    type Guild,
} from "discord.js";
import pg from "pg";
import { env } from "@gatekeeper/config";
import { Prisma, type PrismaClient } from "@gatekeeper/database";
import { connectTallyWebhook } from "./tallyWebhooks.js";
import { getSavedTallyApiKey, migrateLegacyTallyKey } from "./tallyCredentials.js";
import { createTallyClient } from "./tallyClient.js";
import {
    TallyApiError,
    fetchTallyFormDetails,
    fetchTallySubmissions,
    type TallyQuestion,
    type TallySubmission as TallyApiSubmission,
} from "./tallyApi.js";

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

function isUnknownMessage(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === 10008;
}

export function buildTallyPaginator(
    input: {
        id: string;
        submissionId: string;
        qaJson: unknown;
        pageSize: number;
        tallyFormName: string;
        tallyFormId: string;
        isPartial?: boolean;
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
                `## ${clip(input.tallyFormName, 100)}\nForm: \`${clip(input.tallyFormId, 100)}\` • Submission: \`${clip(input.submissionId, 100)}\`${input.isPartial ? "\n⏳ **Unfinished** — this response hasn't been submitted yet." : ""}`,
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

export function buildTallySetupPanel(input: {
    id: string;
    tallyFormId: string;
    tallyFormName: string | null;
}) {
    const section = new SectionBuilder()
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                `## ${clip(input.tallyFormName || "Tally form submissions", 100)}\nForm: \`${clip(input.tallyFormId, 100)}\`\nUse the button to check Tally for new completed submissions.`,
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
            if (!isUnknownMessage(error)) throw error;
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

export async function registerTallyForm(
    prisma: PrismaClient,
    guild: Guild,
    input: {
        formId: string;
        apiKey: string;
        channelId: string | null;
        credentialUserId: string | null;
        credentialId: string | null;
    },
 ) {
    const formDetails = await fetchTallyFormDetails(input.apiKey, input.formId);
    const settings = input.channelId
        ? null
        : await prisma.tallyGuildSettings.findUnique({
            where: { guildId: guild.id },
            select: { defaultChannelId: true },
        });
    const destinationChannelId = input.channelId ?? settings?.defaultChannelId;
    if (!destinationChannelId) {
        throw new Error(
            "Set a server default with `/tally set-default` or choose a channel override for this form.",
        );
    }

    const channel = await guild.channels.fetch(destinationChannelId);
    if (
        !channel ||
        !channel.isTextBased() ||
        !("send" in channel) ||
        !("permissionsFor" in channel)
    ) {
        throw new Error("Choose a sendable text channel in this server.");
    }

    const botMember = await guild.members.fetchMe();
    if (
        !channel.permissionsFor(botMember)?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
        ])
    ) {
        throw new Error("I need permission to view and send messages in the destination channel.");
    }

    const existingRoute = await prisma.tallyFormRoute.findUnique({
        where: { tallyFormId_guildId: { tallyFormId: input.formId, guildId: guild.id } },
    });
    const baselineAt = new Date();
    const route = await prisma.tallyFormRoute.upsert({
        where: { tallyFormId_guildId: { tallyFormId: input.formId, guildId: guild.id } },
        update: {
            channelId: input.channelId,
            tallyFormName: formDetails.name,
            credentialUserId: input.credentialUserId,
            credentialId: input.credentialId,
            // Pro consent is asked again each time a form is set up.
            proEnabled: false,
            partialsSince: null,
            ...(!existingRoute?.syncInitialized
                ? { syncInitialized: true, lastSyncAt: baselineAt }
                : {}),
        },
        create: {
            tallyFormId: input.formId,
            tallyFormName: formDetails.name,
            guildId: guild.id,
            channelId: input.channelId,
            credentialUserId: input.credentialUserId,
            credentialId: input.credentialId,
            defaultPageSize: 3,
            syncInitialized: true,
            lastSyncAt: baselineAt,
        },
    });

    let webhookNote: string;
    try {
        webhookNote = await connectTallyWebhook(prisma, route, input.apiKey)
            ? "New responses will post here as soon as they are submitted."
            : "Instant delivery is off because the bot's API has no public address.";
    } catch (error) {
        const reason = error instanceof Error ? error.message : "Unknown Tally error";
        webhookNote = `I couldn't turn on instant delivery (${reason}). Use the refresh button, or run \`/tally set-form\` again to retry.`;
    }

    return { route, destinationChannelId, webhookNote };
}

/** Connects forms tracked before instant delivery existed; failures leave polling and refresh working. */
async function ensureTallyWebhook(prisma: PrismaClient, routeId: string, apiKey: string) {
    try {
        const route = await prisma.tallyFormRoute.findUnique({ where: { id: routeId } });
        if (route && !route.webhookSecret) await connectTallyWebhook(prisma, route, apiKey);
    } catch {
        return;
    }
}

const activeQueueClients = new WeakSet<Client>();
const SYNC_LEASE_MS = 2 * 60_000;
const TALLY_POLL_INTERVAL_MS = 60_000;

export function formatTallyAnswer(value: unknown, question?: TallyQuestion): string {
    if (value === null || value === undefined) return "";
    if (Array.isArray(value)) {
        const columns = new Map(
            question?.fields
                .filter((field) => field.type === "MATRIX_COLUMN")
                .map((field) => [field.uuid, field.title]),
        );
        return value
            .map((item) =>
                typeof item === "string"
                    ? columns.get(item) ?? item
                    : formatTallyAnswer(item, question),
            )
            .join(", ");
    }
    if (typeof value === "object") {
        const rows = new Map(
            question?.fields
                .filter((field) => field.type === "MATRIX_ROW")
                .map((field) => [field.uuid, field.title]),
        );
        if (rows.size > 0 && !Array.isArray(value)) {
            return Object.entries(value)
                .map(([rowId, answer]) =>
                    `${rows.get(rowId) ?? rowId}: ${formatTallyAnswer(answer, question) || "_No answer_"}`,
                )
                .join("\n");
        }
        return JSON.stringify(value) ?? "";
    }
    return String(value);
}

function mapTallyAnswers(
    submission: TallyApiSubmission,
    questions: TallyQuestion[],
): QaPair[] {
    const questionById = new Map(questions.map((question) => [question.id, question]));
    return submission.responses.map((response, index) => {
        const question = questionById.get(response.questionId);
        const hasMatrixRows = question?.fields.some((field) => field.type === "MATRIX_ROW");
        return {
            key: response.questionId,
            question: question?.title ?? `Question ${index + 1}`,
            answer: hasMatrixRows
                ? formatTallyAnswer(response.answer, question)
                : response.formattedAnswer ?? formatTallyAnswer(response.answer, question),
        };
    });
}

const PARTIAL_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const PARTIAL_RECHECK_LIMIT = 10;

/**
 * Stores a response once. An unfinished one is updated as the respondent continues and
 * replaced when completed; a completed one is never changed back. Returns true if anything changed.
 */
export async function storeTallyResponse(
    prisma: PrismaClient,
    route: { id: string; defaultPageSize: number },
    submissionId: string,
    qa: QaPair[],
    isPartial: boolean,
): Promise<boolean> {
    const qaJson = qa as unknown as Prisma.InputJsonValue;
    try {
        await prisma.tallySubmission.create({
            data: {
                tallyFormRouteId: route.id,
                submissionId,
                qaJson,
                isPartial,
                pageSize: route.defaultPageSize,
                deliveryStatus: "pending",
            },
        });
        return true;
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
    }

    const existing = await prisma.tallySubmission.findUnique({
        where: { tallyFormRouteId_submissionId: { tallyFormRouteId: route.id, submissionId } },
        select: { id: true, isPartial: true, qaJson: true },
    });
    // Postgres reorders JSON keys, so compare the values rather than the serialized objects.
    const answers = (value: unknown) => JSON.stringify(getQaPairs(value));
    if (!existing?.isPartial || (isPartial && answers(existing.qaJson) === answers(qa))) return false;

    const updated = await prisma.tallySubmission.updateMany({
        where: { id: existing.id, isPartial: true },
        data: { qaJson, isPartial, deliveryStatus: "pending", deliveryStartedAt: null },
    });
    return updated.count > 0;
}

async function syncPartialResponses(
    prisma: PrismaClient,
    route: { id: string; tallyFormId: string; defaultPageSize: number; partialsSince: Date },
    apiKey: string,
    now: Date,
    completedIds: Set<string>,
): Promise<number> {
    const windowStart = new Date(now.getTime() - PARTIAL_LOOKBACK_MS);
    const since = route.partialsSince > windowStart ? route.partialsSince : windowStart;
    const page = await fetchTallySubmissions(apiKey, route.tallyFormId, since, now, "partial");

    let fetched = 0;
    for (const submission of page.submissions) {
        if (submission.formId !== route.tallyFormId || submission.responses.length === 0) continue;
        if (completedIds.has(submission.id)) continue;
        if (await storeTallyResponse(prisma, route, submission.id, mapTallyAnswers(submission, page.questions), true)) {
            fetched += 1;
        }
    }

    // Ones no longer listed as unfinished may have been completed since.
    const listed = new Set([...completedIds, ...page.submissions.map((submission) => submission.id)]);
    const stored = await prisma.tallySubmission.findMany({
        where: { tallyFormRouteId: route.id, isPartial: true, createdAt: { gt: since } },
        select: { submissionId: true },
    });
    const client = createTallyClient(apiKey);
    for (const { submissionId } of stored.filter((item) => !listed.has(item.submissionId)).slice(0, PARTIAL_RECHECK_LIMIT)) {
        let detail;
        try {
            detail = await client.getSubmission(route.tallyFormId, submissionId);
        } catch (error) {
            if (error instanceof TallyApiError && error.status === 404) continue;
            throw error;
        }
        const submission = detail.submission as unknown as TallyApiSubmission;
        if (!submission.isCompleted) continue;
        const qa = mapTallyAnswers(submission, detail.questions as unknown as TallyQuestion[]);
        if (await storeTallyResponse(prisma, route, submissionId, qa, false)) fetched += 1;
    }

    return fetched;
}

async function syncTallyRoute(prisma: PrismaClient, routeId: string, apiKey: string) {
    const syncStartedAt = new Date();
    const claim = await prisma.tallyFormRoute.updateMany({
        where: {
            id: routeId,
            OR: [
                { syncStartedAt: null },
                { syncStartedAt: { lt: new Date(syncStartedAt.getTime() - SYNC_LEASE_MS) } },
            ],
        },
        data: { syncStartedAt },
    });
    if (claim.count === 0) {
        return { busy: true, initialized: false, fetched: 0 };
    }

    try {
        const route = await prisma.tallyFormRoute.findUnique({
            where: { id: routeId },
            include: { credential: { select: { proEnabled: true } } },
        });
        if (!route) throw new Error(`Tally form route ${routeId} no longer exists`);

        const formDetails = route.tallyFormName
            ? null
            : await fetchTallyFormDetails(apiKey, route.tallyFormId);

        if (!route.syncInitialized || !route.lastSyncAt) {
            await prisma.tallyFormRoute.update({
                where: { id: routeId },
                data: {
                    ...(formDetails ? { tallyFormName: formDetails.name } : {}),
                    syncInitialized: true,
                    lastSyncAt: syncStartedAt,
                    syncStartedAt: null,
                    syncError: null,
                },
            });
            return { busy: false, initialized: true, fetched: 0 };
        }

        const page = await fetchTallySubmissions(
            apiKey,
            route.tallyFormId,
            route.lastSyncAt,
            syncStartedAt,
        );
        const submissions = [...page.submissions].sort(
            (left, right) =>
                new Date(left.submittedAt).getTime() - new Date(right.submittedAt).getTime(),
        );

        let fetched = 0;
        for (const submission of submissions) {
            if (submission.formId !== route.tallyFormId) {
                throw new Error(
                    `Tally API returned submission ${submission.id} for unexpected form ${submission.formId}`,
                );
            }

            const qa = mapTallyAnswers(submission, page.questions);
            if (await storeTallyResponse(prisma, route, submission.id, qa, false)) fetched += 1;
        }

        // A failure here (such as a lapsed plan) must not hold back completed responses.
        let partialError: string | null = null;
        // One-time-key routes have no credential; their consent is on the route alone.
        if (route.proEnabled && route.partialsSince && (route.credential?.proEnabled ?? true)) {
            try {
                fetched += await syncPartialResponses(
                    prisma,
                    { ...route, partialsSince: route.partialsSince },
                    apiKey,
                    syncStartedAt,
                    new Set(submissions.map((submission) => submission.id)),
                );
            } catch (error) {
                partialError = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
            }
        }

        await prisma.tallyFormRoute.update({
            where: { id: route.id },
            data: {
                ...(formDetails ? { tallyFormName: formDetails.name } : {}),
                lastSyncAt: syncStartedAt,
                syncStartedAt: null,
                syncError: partialError,
            },
        });
        return { busy: false, initialized: false, fetched };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await prisma.tallyFormRoute.update({
            where: { id: routeId },
            data: {
                syncStartedAt: null,
                syncError: message.slice(0, 1_000),
            },
        });
        throw error;
    }
}

export async function refreshTallyForm(
    client: Client,
    prisma: PrismaClient,
    routeId: string,
    apiKey: string,
) {
    const sync = await syncTallyRoute(prisma, routeId, apiKey);
    await ensureTallyWebhook(prisma, routeId, apiKey);
    const delivery = await processTallyQueue(client, prisma, routeId);
    if (!delivery) return null;
    return { ...sync, ...delivery };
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
                    tallyFormName: submission.tallyFormRoute.tallyFormName ?? "Tally form response",
                }, submission.currentPage);
                const content = {
                    flags: payload.flags,
                    components: payload.components,
                    allowedMentions: payload.allowedMentions,
                };

                // An already posted response (an unfinished one that changed) is edited in place.
                let messageId = submission.discordMessageId;
                if (messageId) {
                    try {
                        await channel.messages.edit(messageId, content);
                    } catch (error) {
                        if (!isUnknownMessage(error)) throw error;
                        // Don't repost a deleted unfinished response, but do post its completion.
                        if (!submission.isPartial) messageId = null;
                    }
                }
                messageId ??= (await channel.send(content)).id;

                await prisma.tallySubmission.update({
                    where: { id: submission.id },
                    data: { discordMessageId: messageId, currentPage: payload.page },
                });
                // Stays pending if the answers changed while this was being sent.
                await prisma.tallySubmission.updateMany({
                    where: { id: submission.id, deliveryStatus: "processing" },
                    data: {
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
    let processing = false;
    let requested = false;
    const processQueue = async () => {
        requested = true;
        if (processing) return;
        processing = true;
        try {
            while (requested) {
                requested = false;
                await processTallyQueue(client, prisma);
            }
        } catch {
            return;
        } finally {
            processing = false;
        }
    };

    // The API sends this notification when a Tally webhook queues a response.
    const listenForSubmissions = async () => {
        const listener = new pg.Client({ connectionString: env.DATABASE_URL });
        let retrying = false;
        const retry = () => {
            if (retrying) return;
            retrying = true;
            void listener.end().catch(() => undefined);
            setTimeout(() => void listenForSubmissions(), POLL_INTERVAL_MS);
        };
        listener.on("error", retry);
        listener.on("end", retry);
        listener.on("notification", () => void processQueue());

        try {
            await listener.connect();
            await listener.query("LISTEN tally_submission");
            await processQueue();
        } catch {
            retry();
        }
    };

    const syncForms = async () => {
        try {
            const routes = await prisma.tallyFormRoute.findMany({
                where: { OR: [{ credentialId: { not: null } }, { credentialUserId: { not: null } }] },
                select: { id: true, credentialId: true, credentialUserId: true },
                orderBy: { createdAt: "asc" },
            });
            for (const route of routes) {
                try {
                    if (!route.credentialId && route.credentialUserId) {
                        await migrateLegacyTallyKey(prisma, route.credentialUserId);
                    }
                    const current = await prisma.tallyFormRoute.findUnique({
                        where: { id: route.id },
                        select: { credentialId: true },
                    });
                    if (!current?.credentialId) continue;
                    const apiKey = await getSavedTallyApiKey(prisma, current.credentialId);
                    if (!apiKey) continue;
                    await syncTallyRoute(prisma, route.id, apiKey);
                    await ensureTallyWebhook(prisma, route.id, apiKey);
                } catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    await prisma.tallyFormRoute.update({
                        where: { id: route.id },
                        data: { syncError: message.slice(0, 1_000) },
                    });
                }
            }
        } catch {
            return;
        }
    };

    if (!client.shard || client.shard.ids[0] === 0) {
        void syncForms();
        setInterval(() => void syncForms(), TALLY_POLL_INTERVAL_MS);
    }

    void listenForSubmissions();
    void processQueue();
    setInterval(() => void processQueue(), POLL_INTERVAL_MS);
}
