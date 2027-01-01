import { fetchTallyPlan } from "../helpers/plan.js";
import { getForm } from "../requests/forms/getForm.js";
import { db } from "./db.js";

/** The plan to offer Pro features for, or null for free accounts and failed checks. */
export async function getTallyKeyProPlan(apiKey: string): Promise<string | null> {
    try {
        const plan = await fetchTallyPlan(apiKey);
        return plan === "FREE" ? null : plan;
    } catch {
        return null;
    }
}

/** Whether the form saves unfinished responses in Tally; false if that can't be checked. */
export async function hasTallyPartials(apiKey: string, formId: string): Promise<boolean> {
    try {
        return Boolean((await getForm(apiKey, formId)).settings?.hasPartialSubmissions);
    } catch {
        return false;
    }
}

/**
 * Turns a form's Pro features on or off. With a saved key only its owner may;
 * a one-time-key form belongs to the member tracking it and to admins.
 */
export async function setTallyFormPro(
    guildId: string,
    formId: string,
    actor: { userId: string; isAdmin: boolean },
    enabled: boolean,
): Promise<"updated" | "untracked" | "not-owner" | "key-off"> {
    const route = await db().tallyFormRoute.findUnique({
        where: { tallyFormId_guildId: { tallyFormId: formId, guildId } },
        include: { credential: { select: { ownerId: true, proEnabled: true } } },
    });
    if (!route) return "untracked";
    const allowed = route.credential
        ? route.credential.ownerId === actor.userId
        : actor.isAdmin || route.trackedById === actor.userId;
    if (!allowed) return "not-owner";
    if (enabled && route.credential && !route.credential.proEnabled) return "key-off";
    await db().tallyFormRoute.update({
        where: { id: route.id },
        data: { proEnabled: enabled, partialsSince: enabled ? new Date() : null },
    });
    return "updated";
}
