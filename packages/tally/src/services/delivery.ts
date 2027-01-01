import { env } from "@gatekeeper/config";
import pg from "pg";
import { getQaPairs } from "../helpers/answers.js";
import type { TallyQaPair } from "../types.js";
import { db } from "./db.js";
import { ensureTallyWebhook, syncSavedTallyForms, syncTallyRoute } from "./sync.js";

const QUEUE_INTERVAL_MS = 10_000;
const FORM_POLL_INTERVAL_MS = 60_000;
const CLAIM_LEASE_MS = 2 * 60_000;

/** One page of a stored response, ready to be rendered. */
export interface TallyPage {
    id: string;
    submissionId: string;
    formId: string;
    formName: string;
    isPartial: boolean;
    pairs: TallyQaPair[];
    page: number;
    totalPages: number;
    totalAnswers: number;
}

/** How responses reach the chat platform; the package handles all queue state. */
export interface TallyDelivery {
    /** Servers this process can post to. */
    guildIds(): string[];
    /** Edits `messageId` or posts a new message, and returns the message's ID. */
    send(target: { channelId: string; messageId: string | null; page: TallyPage }): Promise<string>;
}

type StoredSubmission = {
    id: string;
    submissionId: string;
    qaJson: unknown;
    pageSize: number;
    isPartial: boolean;
    tallyFormRoute: { tallyFormId: string; tallyFormName: string | null };
};

export function paginateTallySubmission(submission: StoredSubmission, requestedPage: number): TallyPage {
    const qa = getQaPairs(submission.qaJson);
    const pageSize = Math.min(3, Math.max(1, Math.floor(submission.pageSize) || 1));
    const totalPages = Math.max(1, Math.ceil(qa.length / pageSize));
    const page = Math.min(Math.max(0, requestedPage), totalPages - 1);
    return {
        id: submission.id,
        submissionId: submission.submissionId,
        formId: submission.tallyFormRoute.tallyFormId,
        formName: submission.tallyFormRoute.tallyFormName ?? "Tally form response",
        isPartial: submission.isPartial,
        pairs: qa.slice(page * pageSize, (page + 1) * pageSize),
        page,
        totalPages,
        totalAnswers: qa.length,
    };
}

/** Moves a posted response by `step` pages, or returns null if that message no longer holds it. */
export async function turnTallyPage(
    id: string,
    messageId: string,
    guildId: string | null,
    step: number,
): Promise<TallyPage | null> {
    const submission = await db().tallySubmission.findUnique({
        where: { id },
        include: { tallyFormRoute: true },
    });
    if (!submission || submission.discordMessageId !== messageId || submission.tallyFormRoute.guildId !== guildId) {
        return null;
    }
    const page = paginateTallySubmission(submission, submission.currentPage + step);
    await db().tallySubmission.update({ where: { id }, data: { currentPage: page.page } });
    return page;
}

/** The form's own channel, otherwise the server default. */
export async function tallyDestinationChannel(
    route: { channelId: string | null; guildId: string },
): Promise<string | null> {
    if (route.channelId) return route.channelId;
    const settings = await db().tallyGuildSettings.findUnique({
        where: { guildId: route.guildId },
        select: { defaultChannelId: true },
    });
    return settings?.defaultChannelId ?? null;
}

let delivering = false;

export async function processTallyQueue(delivery: TallyDelivery, routeId?: string) {
    const guildIds = delivery.guildIds();
    if (delivering || guildIds.length === 0) return null;
    delivering = true;

    let delivered = 0;
    let failed = 0;
    const route = { guildId: { in: guildIds }, ...(routeId ? { id: routeId } : {}) };

    try {
        await db().tallySubmission.updateMany({
            where: {
                deliveryStatus: "processing",
                deliveryStartedAt: { lt: new Date(Date.now() - CLAIM_LEASE_MS) },
                tallyFormRoute: route,
            },
            data: { deliveryStatus: "pending", deliveryStartedAt: null },
        });

        const pending = await db().tallySubmission.findMany({
            where: { deliveryStatus: "pending", tallyFormRoute: route },
            include: { tallyFormRoute: true },
            orderBy: { createdAt: "asc" },
            take: 20,
        });

        for (const submission of pending) {
            const claim = await db().tallySubmission.updateMany({
                where: { id: submission.id, deliveryStatus: "pending" },
                data: {
                    deliveryStatus: "processing",
                    deliveryStartedAt: new Date(),
                    deliveryAttempts: { increment: 1 },
                },
            });
            if (claim.count === 0) continue;

            try {
                const channelId = await tallyDestinationChannel(submission.tallyFormRoute);
                if (!channelId) {
                    throw new Error(
                        `No destination channel is configured for Tally form ${submission.tallyFormRoute.tallyFormId}`,
                    );
                }

                const page = paginateTallySubmission(submission, submission.currentPage);
                const messageId = await delivery.send({ channelId, messageId: submission.discordMessageId, page });
                // An unchanged ID is still wherever it was first posted.
                const postedChannelId = messageId === submission.discordMessageId
                    ? submission.discordChannelId ?? channelId
                    : channelId;

                await db().tallySubmission.update({
                    where: { id: submission.id },
                    data: { discordMessageId: messageId, discordChannelId: postedChannelId, currentPage: page.page },
                });
                await db().tallySubmission.updateMany({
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
                await db().tallySubmission.update({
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

        const remaining = await db().tallySubmission.count({
            where: { deliveryStatus: "pending", tallyFormRoute: route },
        });
        return { delivered, failed, remaining };
    } finally {
        delivering = false;
    }
}

/** Fetches new responses for one form and posts them. Returns null if a delivery run is already busy. */
export async function refreshTallyForm(delivery: TallyDelivery, routeId: string, apiKey: string) {
    const sync = await syncTallyRoute(routeId, apiKey);
    await ensureTallyWebhook(routeId, apiKey);
    const result = await processTallyQueue(delivery, routeId);
    return result ? { ...sync, ...result } : null;
}

/** Posts queued responses as webhooks arrive; with `pollForms`, also checks saved-key forms every minute. */
export function startTallyWorker(delivery: TallyDelivery, { pollForms }: { pollForms: boolean }): void {
    let processing = false;
    let requested = false;
    const processQueue = async () => {
        requested = true;
        if (processing) return;
        processing = true;
        try {
            while (requested) {
                requested = false;
                await processTallyQueue(delivery);
            }
        } catch {
            return;
        } finally {
            processing = false;
        }
    };

    const listenForSubmissions = async () => {
        const listener = new pg.Client({ connectionString: env.DATABASE_URL });
        let retrying = false;
        const retry = () => {
            if (retrying) return;
            retrying = true;
            void listener.end().catch(() => undefined);
            setTimeout(() => void listenForSubmissions(), QUEUE_INTERVAL_MS);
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

    if (pollForms) {
        const poll = () => void syncSavedTallyForms().catch(() => undefined);
        poll();
        setInterval(poll, FORM_POLL_INTERVAL_MS);
    }

    void listenForSubmissions();
    void processQueue();
    setInterval(() => void processQueue(), QUEUE_INTERVAL_MS);
}
