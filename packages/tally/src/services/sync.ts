import { Prisma } from "@gatekeeper/database";
import { getQaPairs, mapTallyAnswers } from "../helpers/answers.js";
import { fetchTallyFormDetails } from "../helpers/forms.js";
import { fetchTallySubmissions } from "../helpers/submissions.js";
import { TallyApiError } from "../http.js";
import { getSubmission } from "../requests/submissions/getSubmission.js";
import type { TallyQaPair, TallyQuestion, TallySubmission as TallyApiSubmission } from "../types.js";
import { db } from "./db.js";
import { getSavedTallyApiKey, migrateLegacyTallyKey } from "./keys.js";
import { connectTallyWebhook } from "./webhooks.js";

const SYNC_LEASE_MS = 2 * 60_000;
const PARTIAL_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const PARTIAL_RECHECK_LIMIT = 10;

/** Connects forms tracked before instant delivery existed; failures leave polling and refresh working. */
export async function ensureTallyWebhook(routeId: string, apiKey: string): Promise<void> {
    try {
        const route = await db().tallyFormRoute.findUnique({ where: { id: routeId } });
        if (route && !route.webhookSecret) await connectTallyWebhook(route, apiKey);
    } catch {
        return;
    }
}

export async function storeTallyResponse(
    route: { id: string; defaultPageSize: number },
    submissionId: string,
    qa: TallyQaPair[],
    isPartial: boolean,
): Promise<boolean> {
    const qaJson = qa as unknown as Prisma.InputJsonValue;
    try {
        await db().tallySubmission.create({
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

    const existing = await db().tallySubmission.findUnique({
        where: { tallyFormRouteId_submissionId: { tallyFormRouteId: route.id, submissionId } },
        select: { id: true, isPartial: true, qaJson: true },
    });

    const answers = (value: unknown) => JSON.stringify(getQaPairs(value));
    if (!existing?.isPartial || (isPartial && answers(existing.qaJson) === answers(qa))) return false;

    const updated = await db().tallySubmission.updateMany({
        where: { id: existing.id, isPartial: true },
        data: { qaJson, isPartial, deliveryStatus: "pending", deliveryStartedAt: null },
    });
    return updated.count > 0;
}

async function syncPartialResponses(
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
        if (await storeTallyResponse(route, submission.id, mapTallyAnswers(submission, page.questions), true)) {
            fetched += 1;
        }
    }

    const listed = new Set([...completedIds, ...page.submissions.map((submission) => submission.id)]);
    const stored = await db().tallySubmission.findMany({
        where: { tallyFormRouteId: route.id, isPartial: true, createdAt: { gt: since } },
        select: { submissionId: true },
    });
    for (const { submissionId } of stored.filter((item) => !listed.has(item.submissionId)).slice(0, PARTIAL_RECHECK_LIMIT)) {
        let detail;
        try {
            detail = await getSubmission(apiKey, route.tallyFormId, submissionId);
        } catch (error) {
            if (error instanceof TallyApiError && error.status === 404) continue;
            throw error;
        }
        const submission = detail.submission as unknown as TallyApiSubmission;
        if (!submission.isCompleted) continue;
        const qa = mapTallyAnswers(submission, detail.questions as unknown as TallyQuestion[]);
        if (await storeTallyResponse(route, submissionId, qa, false)) fetched += 1;
    }

    return fetched;
}

export async function syncTallyRoute(routeId: string, apiKey: string) {
    const syncStartedAt = new Date();
    const claim = await db().tallyFormRoute.updateMany({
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
        const route = await db().tallyFormRoute.findUnique({
            where: { id: routeId },
            include: { credential: { select: { proEnabled: true } } },
        });
        if (!route) throw new Error(`Tally form route ${routeId} no longer exists`);

        const formDetails = route.tallyFormName
            ? null
            : await fetchTallyFormDetails(apiKey, route.tallyFormId);

        if (!route.syncInitialized || !route.lastSyncAt) {
            await db().tallyFormRoute.update({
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
            if (await storeTallyResponse(route, submission.id, qa, false)) fetched += 1;
        }

        let partialError: string | null = null;
        if (route.proEnabled && route.partialsSince && (route.credential?.proEnabled ?? true)) {
            try {
                fetched += await syncPartialResponses(
                    { ...route, partialsSince: route.partialsSince },
                    apiKey,
                    syncStartedAt,
                    new Set(submissions.map((submission) => submission.id)),
                );
            } catch (error) {
                partialError = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
            }
        }

        await db().tallyFormRoute.update({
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
        await db().tallyFormRoute.update({
            where: { id: routeId },
            data: {
                syncStartedAt: null,
                syncError: message.slice(0, 1_000),
            },
        });
        throw error;
    }
}

/** Checks every form that has a saved key. */
export async function syncSavedTallyForms(): Promise<void> {
    const routes = await db().tallyFormRoute.findMany({
        where: { OR: [{ credentialId: { not: null } }, { credentialUserId: { not: null } }] },
        select: { id: true, credentialId: true, credentialUserId: true },
        orderBy: { createdAt: "asc" },
    });
    for (const route of routes) {
        try {
            if (!route.credentialId && route.credentialUserId) {
                await migrateLegacyTallyKey(route.credentialUserId);
            }
            const current = await db().tallyFormRoute.findUnique({
                where: { id: route.id },
                select: { credentialId: true },
            });
            if (!current?.credentialId) continue;
            const apiKey = await getSavedTallyApiKey(current.credentialId);
            if (!apiKey) continue;
            await syncTallyRoute(route.id, apiKey);
            await ensureTallyWebhook(route.id, apiKey);
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            await db().tallyFormRoute.update({
                where: { id: route.id },
                data: { syncError: message.slice(0, 1_000) },
            });
        }
    }
}
