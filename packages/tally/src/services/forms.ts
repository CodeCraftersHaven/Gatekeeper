import { fetchTallyFormDetails } from "../helpers/forms.js";
import { db } from "./db.js";
import { getSavedTallyApiKey } from "./keys.js";
import { connectTallyWebhook, disconnectTallyWebhook } from "./webhooks.js";

const routeKey = (guildId: string, formId: string) => ({ tallyFormId_guildId: { tallyFormId: formId, guildId } });

/** Autocomplete choices for forms tracked in a server; `proOnly` limits them to forms with insights. */
export async function searchTallyForms(
    guildId: string,
    search: string,
    { proOnly = false }: { proOnly?: boolean } = {},
): Promise<{ name: string; value: string }[]> {
    const routes = await db().tallyFormRoute.findMany({
        where: {
            guildId,
            ...(proOnly ? { proEnabled: true, credentialId: { not: null } } : {}),
            OR: [
                { tallyFormId: { contains: search, mode: "insensitive" } },
                { tallyFormName: { contains: search, mode: "insensitive" } },
            ],
        },
        select: { tallyFormId: true, tallyFormName: true },
        orderBy: { tallyFormId: "asc" },
        take: 25,
    });
    return routes.map((route) => ({
        name: `${route.tallyFormName || "Tally form"} (${route.tallyFormId})`.slice(0, 100),
        value: route.tallyFormId,
    }));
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
    },
    assertChannel: (channelId: string) => Promise<void>,
) {
    const formDetails = await fetchTallyFormDetails(input.apiKey, input.formId);
    const settings = input.channelId
        ? null
        : await db().tallyGuildSettings.findUnique({
            where: { guildId: input.guildId },
            select: { defaultChannelId: true },
        });
    const destinationChannelId = input.channelId ?? settings?.defaultChannelId;
    if (!destinationChannelId) {
        throw new Error(
            "Set a server default with `/tally set-default` or choose a channel override for this form.",
        );
    }
    await assertChannel(destinationChannelId);

    const existingRoute = await db().tallyFormRoute.findUnique({ where: routeKey(input.guildId, input.formId) });
    const baselineAt = new Date();
    const route = await db().tallyFormRoute.upsert({
        where: routeKey(input.guildId, input.formId),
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
            guildId: input.guildId,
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
        webhookNote = await connectTallyWebhook(route, input.apiKey)
            ? "New responses will post here as soon as they are submitted."
            : "Instant delivery is off because the bot's API has no public address.";
    } catch (error) {
        const reason = error instanceof Error ? error.message : "Unknown Tally error";
        webhookNote = `I couldn't turn on instant delivery (${reason}). Use the refresh button, or run \`/tally set-form\` again to retry.`;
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
    userId: string,
): Promise<{ removed: boolean; webhookLeft: boolean }> {
    const route = await db().tallyFormRoute.findUnique({
        where: routeKey(guildId, formId),
        include: { credential: { select: { id: true, ownerId: true } } },
    });

    let webhookLeft = Boolean(route?.webhookSecret);
    if (route?.webhookSecret && route.credential?.ownerId === userId) {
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
