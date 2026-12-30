import { PermissionFlagsBits, type Guild } from "discord.js";
import type { PrismaClient } from "@gatekeeper/database";
import { TallyApiError } from "./tallyApi.js";
import type {
    TallyDimensions,
    TallyDropOff,
    TallyMetrics,
    TallyPeriod,
    TallySubmissionCounts,
    TallyVisits,
} from "./tallyClient.js";
import { getSavedTallyApiKey } from "./tallyCredentials.js";
import { canUseTallyCredential } from "./tallyPro.js";

export const TALLY_PERIODS: TallyPeriod[] = ["today", "yesterday", "24h", "7d", "30d", "3m", "6m", "12m", "all"];

export function describeTallyError(error: unknown): string {
    if (error instanceof TallyApiError) {
        if (error.status === 401) return "Tally rejected the saved key. Save a new one with `/tally-key save`.";
        if (error.status === 403) return "Tally refused this. It may need a paid plan or a role with more access.";
        if (error.status === 404) return "Tally couldn't find that item with this key.";
        if (error.status === 429) return "Tally's rate limit was reached. Try again in a minute.";
    }
    return error instanceof Error ? error.message : "Unknown Tally error";
}

/** Insights need a Pro-enabled form, a saved key the member may use, and access to the form's channel. */
export async function getTallyInsightsAccess(
    prisma: PrismaClient,
    guild: Guild,
    formId: string,
    userId: string,
): Promise<{ apiKey: string; formName: string } | { error: string }> {
    const route = await prisma.tallyFormRoute.findFirst({
        where: { guildId: guild.id, tallyFormId: formId },
        include: { credential: true },
    });
    if (!route) return { error: "That form isn't tracked in this server." };

    const channelId = route.channelId ??
        (await prisma.tallyGuildSettings.findUnique({ where: { guildId: guild.id } }))?.defaultChannelId;
    const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
    const member = await guild.members.fetch(userId);
    if (!channel?.permissionsFor(member).has(PermissionFlagsBits.ViewChannel)) {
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

    const apiKey = await getSavedTallyApiKey(prisma, route.credential.id);
    return apiKey
        ? { apiKey, formName: route.tallyFormName ?? formId }
        : { error: "The saved key for this form is no longer available." };
}

function percent(part: number, whole: number): string {
    return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "–";
}

function duration(seconds: number): string {
    const total = Math.round(seconds);
    return total >= 60 ? `${Math.floor(total / 60)}m ${total % 60}s` : `${total}s`;
}

function heading(title: string, formName: string, period: TallyPeriod): string {
    return `## ${title}: ${formName.slice(0, 100)}\n-# Period: ${period}`;
}

export function formatTallyDropOff(formName: string, period: TallyPeriod, dropOff: TallyDropOff): string {
    const title = heading("Drop-off", formName, period);
    if (!dropOff?.stats) return `${title}\nTally has no drop-off data for this period.`;

    const { stats } = dropOff;
    const questions = (dropOff.data ?? []).map((question, index) =>
        `${index + 1}. **${(question.title || question.type || "Untitled").slice(0, 100)}**\n` +
        `-# ${question.answers} answered of ${question.views} views (${percent(question.answers ?? 0, question.views ?? 0)}) • ` +
        `${question.drops} left here (${percent(question.drops ?? 0, question.views ?? 0)})`,
    );
    return [
        title,
        `Visitors **${stats.totalVisitors}** • Started **${stats.formStarts}** • Completed **${stats.formCompletes}** ` +
        `(${percent(stats.formCompletes ?? 0, stats.formStarts ?? 0)} of starts)`,
        `Average completion time: ${duration(stats.completionTimeInSeconds ?? 0)}`,
        ...questions,
    ].join("\n");
}

function sum<T>(data: Record<string, T> | undefined, pick: (item: T) => number | undefined): number {
    return Object.values(data ?? {}).reduce((total, item) => total + (pick(item) ?? 0), 0);
}

export function formatTallyAnalytics(
    formName: string,
    period: TallyPeriod,
    reports: {
        metrics: TallyMetrics;
        visits: TallyVisits;
        counts: TallySubmissionCounts;
        dimensions: TallyDimensions;
    },
): string {
    const { metrics, visits, counts, dimensions } = reports;
    const breakdowns = Object.entries(dimensions ?? {}).flatMap(([name, values]) => {
        const top = Object.entries((values ?? {}) as Record<string, number>)
            .sort(([, left], [, right]) => right - left)
            .slice(0, 3)
            .map(([value, count]) => `${value.slice(0, 60)} (${count})`);
        return top.length ? [`**${name}:** ${top.join(", ")}`] : [];
    });
    return [
        heading("Analytics", formName, period),
        `Visits **${sum(visits?.data, (item) => item.totalVisits)}** • Unique respondents **${metrics?.uniqueRespondents ?? 0}**`,
        `Started **${metrics?.starts ?? 0}** • Completed **${sum(counts?.data, (item) => item.completed)}** • ` +
        `Unfinished **${sum(counts?.data, (item) => item.partial)}**`,
        `Completion rate: ${percent(metrics?.completions ?? 0, metrics?.starts ?? 0)} of starts`,
        ...breakdowns,
    ].join("\n");
}
