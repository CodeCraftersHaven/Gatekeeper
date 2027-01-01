/**
 * Finding the message a response was posted as, and posting it on request.
 * Admins, the form's tracker and members allowed on its saved key post directly;
 * anyone else who can see the form's channel needs the tracker's approval.
 */
import { Prisma } from "@gatekeeper/database";
import { getQaPairs, mapTallyAnswers } from "../helpers/answers.js";
import { getSubmission } from "../requests/submissions/getSubmission.js";
import type { TallyQaPair, TallyQuestion, TallySubmission as TallyApiSubmission } from "../types.js";
import { db } from "./db.js";
import { paginateTallySubmission, tallyDestinationChannel, type TallyPage } from "./delivery.js";
import { listTrackedTallyForms } from "./forms.js";
import { canUseTallyCredential } from "./keys.js";
import type { TallyActor } from "./permissions.js";

const BUSY = "That response is being posted right now. Open the list again in a moment.";
const APPROVAL_TTL_MS = 10 * 60_000;

export interface TallyPostApprovalRequest {
    requestId: string;
    requesterId: string;
    /** Null when the form has no recorded tracker, so an admin has to approve. */
    approverId: string | null;
    submissionId: string;
    formName: string;
}

/** What the chat platform does for posts. */
export interface TallyPostHost {
    /** The message's link, or null if it is gone or can't be reached. */
    findMessage(channelId: string, messageId: string): Promise<string | null>;
    assertChannel(channelId: string): Promise<void>;
    postResponse(channelId: string, page: TallyPage): Promise<{ messageId: string; url: string }>;
    /** Whether the member behind the interaction can see the channel. */
    canViewChannel(channelId: string): Promise<boolean>;
    /** Pings the approver in the channel and returns the message's ID. */
    requestPostApproval(channelId: string, request: TallyPostApprovalRequest): Promise<string>;
}

type TrackedRoute = {
    id: string;
    guildId: string;
    tallyFormId: string;
    tallyFormName: string | null;
    channelId: string | null;
    setupChannelId: string | null;
    trackedById: string | null;
    credentialUserId: string | null;
    defaultPageSize: number;
    credential?: { ownerId: string; access: string; allowedUsers: string[] } | null;
};

interface ResponseData {
    qa: TallyQaPair[];
    isPartial: boolean;
}

const routeInclude = { credential: { select: { ownerId: true, access: true, allowedUsers: true } } } as const;

function findRoute(guildId: string, formId: string) {
    return db().tallyFormRoute.findUnique({
        where: { tallyFormId_guildId: { tallyFormId: formId, guildId } },
        include: routeInclude,
    });
}

function trackerOf(
    route: Pick<TrackedRoute, "trackedById" | "credentialUserId"> & { credential?: { ownerId: string } | null },
): string | null {
    return route.trackedById ?? route.credentialUserId ?? route.credential?.ownerId ?? null;
}

/** Tracked forms whose channel the member can see, plus the ones they manage. */
export async function listVisibleTallyForms(
    guildId: string,
    actor: TallyActor,
    canViewChannel: (channelId: string) => Promise<boolean>,
): Promise<{ formId: string; name: string }[]> {
    const routes = await listTrackedTallyForms(guildId);
    const visible = await Promise.all(routes.map(async (route) => {
        if (actor.isAdmin || trackerOf(route) === actor.userId) return true;
        const channelId = await tallyDestinationChannel(route);
        return channelId ? canViewChannel(channelId) : false;
    }));
    return routes
        .filter((_, index) => visible[index])
        .map((route) => ({ formId: route.tallyFormId, name: route.tallyFormName || "Tally form" }));
}

/** The latest responses the server has stored for a tracked form. */
export async function listStoredTallyResponses(guildId: string, formId: string) {
    const route = await findRoute(guildId, formId);
    if (!route) return [];
    return db().tallySubmission.findMany({
        where: { tallyFormRouteId: route.id },
        select: { submissionId: true, createdAt: true, isPartial: true },
        orderBy: { createdAt: "desc" },
        take: 20,
    });
}

async function findPost(
    route: TrackedRoute,
    post: { discordMessageId: string | null; discordChannelId: string | null },
    host: TallyPostHost,
): Promise<string | null> {
    if (!post.discordMessageId) return null;
    // Older posts have no stored channel, so try the ones the form is known to use.
    const channelIds = post.discordChannelId
        ? [post.discordChannelId]
        : [...new Set([await tallyDestinationChannel(route), route.setupChannelId])];
    for (const channelId of channelIds) {
        if (!channelId) continue;
        const url = await host.findMessage(channelId, post.discordMessageId);
        if (url) return url;
    }
    return null;
}

/** Links to each response's post (null when there is none), or null if the server doesn't track the form. */
export async function findTallyPosts(
    guildId: string,
    formId: string,
    submissionIds: string[],
    host: TallyPostHost,
): Promise<Map<string, string | null> | null> {
    const route = await findRoute(guildId, formId);
    if (!route) return null;

    const stored = await db().tallySubmission.findMany({
        where: { tallyFormRouteId: route.id, submissionId: { in: submissionIds } },
        select: { submissionId: true, discordMessageId: true, discordChannelId: true },
    });
    const posts = new Map(stored.map((post) => [post.submissionId, post]));
    return new Map(await Promise.all(submissionIds.map(async (id): Promise<[string, string | null]> => {
        const post = posts.get(id);
        return [id, post ? await findPost(route, post, host) : null];
    })));
}

function findStored(routeId: string, submissionId: string) {
    return db().tallySubmission.findUnique({
        where: { tallyFormRouteId_submissionId: { tallyFormRouteId: routeId, submissionId } },
    });
}

/** Sends the response and records where it went. `data` is needed only when it isn't stored yet. */
async function sendResponse(
    route: TrackedRoute,
    submissionId: string,
    channelId: string,
    data: ResponseData | null,
    host: TallyPostHost,
): Promise<string> {
    const existing = await findStored(route.id, submissionId);
    const claimed = { deliveryStatus: "processing", deliveryStartedAt: new Date() };

    // Claiming the row keeps the delivery queue from posting it too.
    let id: string;
    if (existing) {
        const claim = await db().tallySubmission.updateMany({
            where: { id: existing.id, deliveryStatus: { not: "processing" } },
            data: claimed,
        });
        if (!claim.count) throw new Error(BUSY);
        id = existing.id;
    } else {
        if (!data) throw new Error("That response is no longer available.");
        try {
            ({ id } = await db().tallySubmission.create({
                data: {
                    ...claimed,
                    tallyFormRouteId: route.id,
                    submissionId,
                    qaJson: data.qa as unknown as Prisma.InputJsonValue,
                    isPartial: data.isPartial,
                    pageSize: route.defaultPageSize,
                },
            }));
        } catch (error) {
            if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new Error(BUSY);
            throw error;
        }
    }

    try {
        const page = paginateTallySubmission({
            id,
            submissionId,
            qaJson: existing ? existing.qaJson : data?.qa,
            pageSize: existing?.pageSize ?? route.defaultPageSize,
            isPartial: existing ? existing.isPartial : Boolean(data?.isPartial),
            tallyFormRoute: route,
        }, 0);
        const { messageId, url } = await host.postResponse(channelId, page);
        await db().tallySubmission.update({
            where: { id },
            data: {
                discordMessageId: messageId,
                discordChannelId: channelId,
                currentPage: 0,
                deliveryStatus: "delivered",
                deliveryStartedAt: null,
                deliveryError: null,
            },
        });
        return url;
    } catch (error) {
        if (existing) {
            await db().tallySubmission.update({
                where: { id },
                data: { deliveryStatus: existing.deliveryStatus, deliveryStartedAt: null },
            });
        } else {
            await db().tallySubmission.delete({ where: { id } });
        }
        throw error;
    }
}

/** Reading it with the requester's own key proves they may see an unstored response. */
async function fetchResponse(apiKey: string, formId: string, submissionId: string): Promise<ResponseData> {
    if (!apiKey) throw new Error("That response is no longer available.");
    const detail = await getSubmission(apiKey, formId, submissionId);
    const submission = detail.submission as unknown as TallyApiSubmission;
    return {
        qa: mapTallyAnswers(submission, detail.questions as unknown as TallyQuestion[]),
        isPartial: !submission.isCompleted,
    };
}

/**
 * Links to a response's post, posting it first if there is none. Members without
 * permission get an approval request sent instead.
 */
export async function postTallyResponse(
    input: { guildId: string; formId: string; submissionId: string; apiKey: string; actor: TallyActor },
    host: TallyPostHost,
): Promise<{ url: string } | { pending: string | null }> {
    const { guildId, formId, submissionId, apiKey, actor } = input;
    const route = await findRoute(guildId, formId);
    if (!route) throw new Error("This server no longer tracks that form.");

    const existing = await findStored(route.id, submissionId);
    const found = existing ? await findPost(route, existing, host) : null;
    if (found) return { url: found };

    const channelId = await tallyDestinationChannel(route);
    if (!channelId) throw new Error("This form has no channel. Set one under **Server forms**.");
    await host.assertChannel(channelId);

    const approverId = trackerOf(route);
    let allowed = actor.isAdmin || approverId === actor.userId;
    if (!allowed) {
        if (!(await host.canViewChannel(channelId))) {
            throw new Error(`You need access to <#${channelId}> to ask for this.`);
        }
        allowed = Boolean(route.credential && canUseTallyCredential(route.credential, actor.userId));
    }

    const data = existing ? null : await fetchResponse(apiKey, formId, submissionId);
    if (allowed) return { url: await sendResponse(route, submissionId, channelId, data, host) };

    const pending = await db().tallyPostRequest.findFirst({
        where: {
            routeId: route.id,
            submissionId,
            requesterId: actor.userId,
            status: "pending",
            expiresAt: { gt: new Date() },
        },
        select: { id: true },
    });
    if (pending) return { pending: approverId };

    const request = await db().tallyPostRequest.create({
        data: {
            routeId: route.id,
            submissionId,
            requesterId: actor.userId,
            channelId,
            expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
            ...(data ? { payload: data as unknown as Prisma.InputJsonValue } : {}),
        },
    });
    try {
        const messageId = await host.requestPostApproval(channelId, {
            requestId: request.id,
            requesterId: actor.userId,
            approverId,
            submissionId,
            formName: route.tallyFormName || "Tally form",
        });
        await db().tallyPostRequest.update({ where: { id: request.id }, data: { messageId } });
    } catch (error) {
        await db().tallyPostRequest.deleteMany({ where: { id: request.id } });
        throw error;
    }
    return { pending: approverId };
}

/** The tracker's or an admin's answer to a request; approving posts the response. */
export async function answerTallyPostRequest(
    input: {
        requestId: string;
        approve: boolean;
        userId: string;
        isAdmin: boolean;
        guildId: string;
        channelId: string;
        messageId: string;
    },
    host: TallyPostHost,
    requesterHasAccess: (requesterId: string, channelId: string) => Promise<boolean>,
): Promise<{ error: string } | { requesterId: string; submissionId: string; url: string | null }> {
    const request = await db().tallyPostRequest.findUnique({
        where: { id: input.requestId },
        include: { route: { include: routeInclude } },
    });
    if (
        !request ||
        request.route.guildId !== input.guildId ||
        request.channelId !== input.channelId ||
        request.messageId !== input.messageId
    ) {
        return { error: "This approval request is no longer valid." };
    }
    if (!input.isAdmin && trackerOf(request.route) !== input.userId) {
        return { error: "Only the member who tracked this form or an admin can respond." };
    }
    if (input.approve) {
        if ((await tallyDestinationChannel(request.route)) !== request.channelId) {
            return { error: "The form's channel changed; nothing was posted." };
        }
        if (!(await requesterHasAccess(request.requesterId, request.channelId))) {
            return { error: "The requester no longer has access to this channel." };
        }
    }

    const claim = await db().tallyPostRequest.updateMany({
        where: { id: request.id, status: "pending", expiresAt: { gt: new Date() } },
        data: { status: input.approve ? "approved" : "denied" },
    });
    if (!claim.count) return { error: "This request has expired or was already handled." };

    const { requesterId, submissionId } = request;
    if (!input.approve) return { requesterId, submissionId, url: null };

    try {
        const existing = await findStored(request.routeId, submissionId);
        const posted = existing ? await findPost(request.route, existing, host) : null;
        const payload = request.payload as { qa?: unknown; isPartial?: unknown } | null;
        const data = payload ? { qa: getQaPairs(payload.qa), isPartial: Boolean(payload.isPartial) } : null;
        const url = posted ?? await sendResponse(request.route, submissionId, request.channelId, data, host);
        return { requesterId, submissionId, url };
    } catch (error) {
        // Left pending so it can be approved again.
        await db().tallyPostRequest.updateMany({ where: { id: request.id }, data: { status: "pending" } });
        throw error;
    }
}
