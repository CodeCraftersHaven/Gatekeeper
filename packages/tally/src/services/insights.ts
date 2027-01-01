import { formatTallyAnalytics, formatTallyDropOff } from "../helpers/insights.js";
import type { TallyPeriod } from "../types.js";
import { getDimensions } from "../requests/analytics/getDimensions.js";
import { getDropOff } from "../requests/analytics/getDropOff.js";
import { getMetrics } from "../requests/analytics/getMetrics.js";
import { getSubmissionCounts } from "../requests/analytics/getSubmissionCounts.js";
import { getVisits } from "../requests/analytics/getVisits.js";
import { db } from "./db.js";
import { canUseTallyCredential, getSavedTallyApiKey } from "./keys.js";

export async function getTallyInsightsAccess(
    input: { guildId: string; formId: string; userId: string },
    canViewChannel: (channelId: string) => Promise<boolean>,
): Promise<{ apiKey: string; formName: string } | { error: string }> {
    const { guildId, formId, userId } = input;
    const route = await db().tallyFormRoute.findFirst({
        where: { guildId, tallyFormId: formId },
        include: { credential: true },
    });
    if (!route) return { error: "That form isn't tracked in this server." };

    const channelId = route.channelId ??
        (await db().tallyGuildSettings.findUnique({ where: { guildId } }))?.defaultChannelId;
    if (!channelId || !(await canViewChannel(channelId))) {
        return { error: "You don't have access to this form's channel." };
    }
    if (!route.credential) {
        return { error: "Insights need a saved key. Register the form again with `/tally set-form` and select one." };
    }
    if (!route.proEnabled || !route.credential.proEnabled) {
        return { error: "Pro features are off for this form. The key owner can turn them on with `/tally pro`." };
    }
    if (!canUseTallyCredential(route.credential, userId)) {
        return { error: "The key owner hasn't allowed you to use their key." };
    }

    const apiKey = await getSavedTallyApiKey(route.credential.id);
    return apiKey
        ? { apiKey, formName: route.tallyFormName ?? formId }
        : { error: "The saved key for this form is no longer available." };
}

export async function getTallyReport(
    kind: "dropoff" | "analytics",
    { apiKey, formName }: { apiKey: string; formName: string },
    formId: string,
    period: TallyPeriod,
): Promise<string> {
    if (kind === "dropoff") {
        return formatTallyDropOff(formName, period, await getDropOff(apiKey, formId, period));
    }
    const [metrics, visits, counts, dimensions] = await Promise.all([
        getMetrics(apiKey, formId, period),
        getVisits(apiKey, formId, period),
        getSubmissionCounts(apiKey, formId, period),
        getDimensions(apiKey, formId, period),
    ]);
    return formatTallyAnalytics(formName, period, { metrics, visits, counts, dimensions });
}
