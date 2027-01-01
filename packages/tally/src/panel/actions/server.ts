import { TALLY_PERIODS } from "../../helpers/insights.js";
import {
    changeTallyDefaultChannel,
    listTrackedTallyForms,
    moveTallyForm,
    registerTallyForm,
    removeTallyForm,
} from "../../services/forms.js";
import { getTallyInsightsAccess, getTallyReport } from "../../services/insights.js";
import { getSavedTallyApiKey, setTallyKeyPro, tallyCredentialChoices } from "../../services/keys.js";
import { canManageTallyRoute, getTallyTrackAccess } from "../../services/permissions.js";
import { getTallyKeyProPlan, hasTallyPartials, setTallyFormPro } from "../../services/pro.js";
import type { TallyPeriod } from "../../types.js";
import {
    confirm,
    confirmOrStop,
    done,
    pick,
    pickForm,
    report,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";
import { saveKeyFlow } from "./keys.js";

type TrackedForm = Awaited<ReturnType<typeof listTrackedTallyForms>>[number];

const PANEL_FAILED = "I couldn't post the refresh panel. Check my channel permissions and try again.";

const canTrack = async (ctx: TallyFlowContext) => (await getTallyTrackAccess(ctx.guildId, ctx.actor)).allowed;
const managesForms = async (ctx: TallyFlowContext) =>
    (await listTrackedTallyForms(ctx.guildId)).some((route) => canManageTallyRoute(route, ctx.actor));

async function* pickTracked(
    ctx: TallyFlowContext,
    filter: (route: TrackedForm) => boolean = (route) => canManageTallyRoute(route, ctx.actor),
): TallyFlow<TrackedForm> {
    const routes = (await listTrackedTallyForms(ctx.guildId)).filter(filter);
    const id = yield* pick(
        "Choose a tracked form",
        routes.map((route) => ({
            label: route.tallyFormName || "Tally form",
            value: route.tallyFormId,
            description: route.tallyFormId,
        })),
        "There are no tracked forms you can use for this.",
    );
    const chosen = routes.find((route) => route.tallyFormId === id);
    if (!chosen) throw new TallyStop("That form is no longer tracked.");
    return chosen;
}

/** Null means the server default. */
async function* pickDestination(ctx: TallyFlowContext): TallyFlow<string | null> {
    const access = await getTallyTrackAccess(ctx.guildId, ctx.actor);
    if (!access.allowed) throw new TallyStop("You aren't allowed to track forms. Ask an admin to allow you in `/setup`.");
    const channelId: string | null = yield {
        type: "channel",
        title: "Where should responses post?",
        channelIds: access.channelIds,
        ...(access.defaultChannelId ? { skip: "Use server default" } : {}),
    };
    return channelId;
}

async function publish(ctx: TallyFlowContext, routeId: string, channelId: string): Promise<boolean> {
    try {
        await ctx.host.publishPanel(routeId, channelId);
        return true;
    } catch {
        return false;
    }
}

export const serverCategory: TallyCategory = {
    id: "server",
    name: "Server forms",
    description: "Forms that post responses in this server.",
    actions: [
        {
            id: "track",
            label: "Track a form",
            description: "Post its responses in a channel",
            available: canTrack,
            async *run(ctx) {
                const chosen = yield* pickForm(ctx, "Which form should I track?");
                const channelId = yield* pickDestination(ctx);
                const keys = await tallyCredentialChoices(ctx.actor.userId, "");
                const choice = yield* pick("Which key should refreshes use?", [
                    { label: "Don't save a key", value: "once", description: "Each refresh asks for one; it is never stored" },
                    { label: "Save this key now", value: "save", description: "Stored encrypted; you choose who may use it" },
                    ...keys.map((key) => ({ label: `Saved: ${key.name}`.slice(0, 100), value: key.value })),
                ]);

                let credentialId: string | null = null;
                let apiKey = ctx.apiKey;
                if (choice === "save") {
                    credentialId = yield* saveKeyFlow(ctx);
                } else if (choice !== "once") {
                    const saved = keys.some((key) => key.value === choice) ? await getSavedTallyApiKey(choice) : null;
                    if (!saved) throw new TallyStop("That key is no longer saved in your profile.");
                    credentialId = choice;
                    apiKey = saved;
                }

                const { route, destinationChannelId, webhookNote } = await registerTallyForm({
                    guildId: ctx.guildId,
                    formId: chosen.id,
                    apiKey,
                    channelId,
                    credentialUserId: credentialId ? ctx.actor.userId : null,
                    credentialId,
                    actor: ctx.actor,
                }, ctx.host.assertChannel);
                const published = await publish(ctx, route.id, destinationChannelId);
                const summary = [
                    `**${chosen.name}** now posts in <#${destinationChannelId}>. ${webhookNote}`,
                    credentialId
                        ? "Your saved key stays encrypted and can't be viewed."
                        : "Your API key was not saved. Each refresh will ask for one.",
                    ...(published ? [] : [PANEL_FAILED]),
                ].join("\n");

                const plan = await getTallyKeyProPlan(apiKey);
                if (!plan || !(yield* confirm(
                    `${summary}\n\nUse Tally ${plan} features for this form? Unfinished responses will post too, marked as unfinished.`,
                    { yes: "Use Pro features", no: "No thanks" },
                ))) {
                    return done(summary);
                }
                if (credentialId) await setTallyKeyPro(ctx.actor.userId, credentialId, true);
                await setTallyFormPro(ctx.guildId, chosen.id, ctx.actor, true);
                const hint = await hasTallyPartials(apiKey, chosen.id)
                    ? ""
                    : "\nAlso turn on **Partial submissions** in the form's Tally settings.";
                const manual = credentialId ? "" : "\nWith a one-time key, unfinished responses appear only when you refresh.";
                return done(`${summary}\nPro features are on.${hint}${manual}`);
            },
        },
        {
            id: "tracked",
            label: "List tracked forms",
            description: "Channels, keys and who tracks them",
            async *run(ctx) {
                const routes = await listTrackedTallyForms(ctx.guildId);
                const { defaultChannelId } = await getTallyTrackAccess(ctx.guildId, ctx.actor);
                const lines = routes.map((route) => {
                    const owner = route.trackedById ?? route.credentialUserId;
                    const channel = route.channelId ?? defaultChannelId;
                    return [
                        `- **${route.tallyFormName || "Tally form"}** (\`${route.tallyFormId}\`) → ${channel ? `<#${channel}>` : "no channel"}`,
                        route.credential ? "saved key" : "asks for a key",
                        ...(route.proEnabled ? ["Pro"] : []),
                        ...(owner ? [`<@${owner}>`] : []),
                    ].join(" • ");
                });
                return report("## Tracked forms", lines, "No forms are tracked in this server.");
            },
        },
        {
            id: "move",
            label: "Change a form's channel",
            description: "Post its responses somewhere else",
            available: managesForms,
            async *run(ctx) {
                const route = yield* pickTracked(ctx);
                const channelId = yield* pickDestination(ctx);
                const moved = await moveTallyForm(
                    { guildId: ctx.guildId, formId: route.tallyFormId, channelId, actor: ctx.actor },
                    ctx.host.assertChannel,
                );
                return done(await publish(ctx, moved.routeId, moved.destinationChannelId)
                    ? `Responses now post in <#${moved.destinationChannelId}>.`
                    : `The channel was saved, but ${PANEL_FAILED}`);
            },
        },
        {
            id: "stop",
            label: "Stop tracking a form",
            description: "No more responses in this server",
            available: managesForms,
            async *run(ctx) {
                const route = yield* pickTracked(ctx);
                yield* confirmOrStop(`Stop tracking **${route.tallyFormName || route.tallyFormId}**?`);
                const { removed, webhookLeft } = await removeTallyForm(ctx.guildId, route.tallyFormId, ctx.actor);
                if (!removed) return done("That form is no longer tracked.");
                return done(`The form is no longer tracked.${webhookLeft
                    ? " Its webhook may still exist in Tally (form → Integrations → Webhooks). Delete it there; anything it sends is ignored."
                    : ""}`);
            },
        },
        {
            id: "form-pro",
            label: "Pro features for a form",
            description: "Unfinished responses and shared insights",
            available: async (ctx) => ctx.plan !== "FREE" && await managesForms(ctx),
            async *run(ctx) {
                const route = yield* pickTracked(ctx);
                const enabled = yield* confirm("Use Pro features for this form?", { yes: "Turn on", no: "Turn off" });
                const result = await setTallyFormPro(ctx.guildId, route.tallyFormId, ctx.actor, enabled);
                const partials = enabled ? " Unfinished responses need **Partial submissions** on in Tally." : "";
                return done({
                    updated: `Pro features are ${enabled ? "on" : "off"} for this form.${partials}`,
                    untracked: "That form is no longer tracked.",
                    "not-owner": "Only the owner of the form's saved key can change this.",
                    "key-off": "Turn on Pro features for that key first, under **My keys**.",
                }[result]);
            },
        },
        {
            id: "insights",
            label: "Shared form insights",
            description: "Reports for tracked Pro forms",
            async *run(ctx) {
                const route = yield* pickTracked(ctx, (item) => item.proEnabled && Boolean(item.credential));
                const access = await getTallyInsightsAccess(
                    { guildId: ctx.guildId, formId: route.tallyFormId, userId: ctx.actor.userId },
                    ctx.host.canViewChannel,
                );
                if ("error" in access) return done(access.error);
                const kind = (yield* pick("Which report?", [
                    { label: "Analytics", value: "analytics" },
                    { label: "Drop-off", value: "dropoff" },
                ])) as "analytics" | "dropoff";
                const period = (yield* pick(
                    "Time range",
                    TALLY_PERIODS.map((value) => ({ label: value, value })),
                )) as TallyPeriod;
                return done(await getTallyReport(kind, access, route.tallyFormId, period));
            },
        },
        {
            id: "default",
            label: "Set the default channel",
            description: "For forms without their own channel",
            available: (ctx) => ctx.actor.isAdmin,
            async *run(ctx) {
                const channelId: string | null = yield {
                    type: "channel",
                    title: "Choose the default channel",
                    channelIds: null,
                    skip: "Clear the default",
                };
                if (!ctx.actor.isAdmin) return done("Only admins can change the default channel.");
                return done(await changeTallyDefaultChannel(ctx.guildId, channelId, ctx.host));
            },
        },
    ],
};
