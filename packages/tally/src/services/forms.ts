import { fetchTallyFormDetails } from "../helpers/forms.js";
import { db } from "./db.js";
import { getSavedTallyApiKey } from "./keys.js";
import { canManageTallyRoute, getTallyTrackAccess, type TallyActor } from "./permissions.js";
import { connectTallyWebhook, disconnectTallyWebhook } from "./webhooks.js";

const NO_DESTINATION = "Choose a channel, or ask an admin to set a default channel in `/tally`.";

const routeKey = (guildId: string, formId: string) => ({ tallyFormId_guildId: { tallyFormId: formId, guildId } });

const NOT_YOURS = "Only an admin or the member tracking this form can change it.";

export function listTrackedTallyForms(guildId: string) {
    return db().tallyFormRoute.findMany({
        where: { guildId },
        include: { credential: { select: { ownerId: true, proEnabled: true } } },
        orderBy: { tallyFormId: "asc" },
    });
}

function assertTallyDestination(
    access: { channelIds: string[] | null },
    destinationChannelId: string,
): void {
    if (access.channelIds && !access.channelIds.includes(destinationChannelId)) {
        throw new Error("You aren't allowed to track forms in that channel. Ask an admin to allow it in `/setup`.");
    }
}

/** Changes where a tracked form posts; null follows the server default. */
export async function moveTallyForm(
    input: { guildId: string; formId: string; channelId: string | null; actor: TallyActor },
    assertChannel: (channelId: string) => Promise<void>,
) {
    const route = await db().tallyFormRoute.findUnique({ where: routeKey(input.guildId, input.formId) });
    if (!route) throw new Error("That form is no longer tracked.");
    if (!canManageTallyRoute(route, input.actor)) throw new Error(NOT_YOURS);

    const access = await getTallyTrackAccess(input.guildId, input.actor);
    const destinationChannelId = input.channelId ?? access.defaultChannelId;
    if (!destinationChannelId) throw new Error(NO_DESTINATION);
    assertTallyDestination(access, destinationChannelId);
    await assertChannel(destinationChannelId);

    await db().tallyFormRoute.update({ where: { id: route.id }, data: { channelId: input.channelId } });
    return { routeId: route.id, destinationChannelId };
}

export async function setTallyDefaultChannel(guildId: string, channelId: string | null): Promise<void> {
    await db().tallyGuildSettings.upsert({
        where: { guildId },
        update: { defaultChannelId: channelId },
        create: { guildId, defaultChannelId: channelId },
    });
}

/** Forms that post to the server's default channel. */
export async function listInheritingTallyRoutes(guildId: string): Promise<string[]> {
    const routes = await db().tallyFormRoute.findMany({
        where: { guildId, channelId: null },
        select: { id: true },
    });
    return routes.map((route) => route.id);
}

/**
 * Changes the server default and moves the refresh panels of forms that use it.
 * Returns what to tell the admin; `assertChannel` should throw for a bad channel.
 */
export async function changeTallyDefaultChannel(
    guildId: string,
    channelId: string | null,
    host: {
        assertChannel: (channelId: string) => Promise<void>;
        publishPanel: (routeId: string, channelId: string) => Promise<void>;
    },
): Promise<string> {
    const inheriting = await listInheritingTallyRoutes(guildId);
    if (!channelId) {
        if (inheriting.length) {
            return `${inheriting.length} form(s) use the default. Give them a channel or stop tracking them first.`;
        }
        await setTallyDefaultChannel(guildId, null);
        return "The default channel was cleared.";
    }
    await host.assertChannel(channelId);
    await setTallyDefaultChannel(guildId, channelId);
    let failed = 0;
    for (const routeId of inheriting) {
        try {
            await host.publishPanel(routeId, channelId);
        } catch {
            failed += 1;
        }
    }
    const warning = failed ? ` I couldn't post ${failed} refresh panel(s); check my channel permissions.` : "";
    return `Forms without their own channel now post in <#${channelId}>.${warning}`;
}

/**
 * Verifies the form with Tally, saves it and turns on instant delivery.
 * `assertChannel` should throw if responses can't be posted in the destination.
 */
export async function registerTallyForm(
    input: {
        guildId: string;
        formId: string;
        apiKey: string;
        channelId: string | null;
        credentialUserId: string | null;
        credentialId: string | null;
        actor: TallyActor;
    },
    assertChannel: (channelId: string) => Promise<void>,
) {
    const existingRoute = await db().tallyFormRoute.findUnique({ where: routeKey(input.guildId, input.formId) });
    if (existingRoute && !canManageTallyRoute(existingRoute, input.actor)) throw new Error(NOT_YOURS);

    const access = await getTallyTrackAccess(input.guildId, input.actor);
    const destinationChannelId = input.channelId ?? access.defaultChannelId;
    if (!destinationChannelId) throw new Error(NO_DESTINATION);
    assertTallyDestination(access, destinationChannelId);
    await assertChannel(destinationChannelId);

    const formDetails = await fetchTallyFormDetails(input.apiKey, input.formId);
    const baselineAt = new Date();
    const route = await db().tallyFormRoute.upsert({
        where: routeKey(input.guildId, input.formId),
        update: {
            channelId: input.channelId,
            tallyFormName: formDetails.name,
            trackedById: input.actor.userId,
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
            guildId: input.guildId,
            channelId: input.channelId,
            trackedById: input.actor.userId,
            credentialUserId: input.credentialUserId,
            credentialId: input.credentialId,
            defaultPageSize: 3,
            syncInitialized: true,
            lastSyncAt: baselineAt,
        },
    });

    let webhookNote: string;
    try {
        webhookNote = await connectTallyWebhook(route, input.apiKey)
            ? "New responses will post here as soon as they are submitted."
            : "Instant delivery is off because the bot's API has no public address.";
    } catch (error) {
        const reason = error instanceof Error ? error.message : "Unknown Tally error";
        webhookNote = `I couldn't turn on instant delivery (${reason}). Use the refresh button, or track the form again from \`/tally\` to retry.`;
    }

    return { route, destinationChannelId, webhookNote };
}

export async function getTallyRoute(routeId: string) {
    return db().tallyFormRoute.findUnique({ where: { id: routeId } });
}

export async function saveTallySetupMessage(routeId: string, channelId: string, messageId: string): Promise<void> {
    await db().tallyFormRoute.update({
        where: { id: routeId },
        data: { setupChannelId: channelId, setupMessageId: messageId },
    });
}

/** `webhookLeft` means the form's webhook still exists in Tally, as only the key owner can delete it. */
export async function removeTallyForm(
    guildId: string,
    formId: string,
    actor: { userId: string; isAdmin: boolean },
): Promise<{ removed: boolean; webhookLeft: boolean }> {
    const route = await db().tallyFormRoute.findUnique({
        where: routeKey(guildId, formId),
        include: { credential: { select: { id: true, ownerId: true } } },
    });
    if (route && !canManageTallyRoute(route, actor)) throw new Error(NOT_YOURS);

    let webhookLeft = Boolean(route?.webhookSecret);
    if (route?.webhookSecret && route.credential?.ownerId === actor.userId) {
        try {
            const apiKey = await getSavedTallyApiKey(route.credential.id);
            if (apiKey) {
                await disconnectTallyWebhook(route, apiKey);
                webhookLeft = false;
            }
        } catch {
            webhookLeft = true;
        }
    }

    const deleted = await db().tallyFormRoute.deleteMany({ where: { tallyFormId: formId, guildId } });
    return { removed: deleted.count > 0, webhookLeft };
}
