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

/** What to ask when a form is set up with a paid key, or null if there is nothing to offer. */
export async function getTallyFormProOffer(
    apiKey: string,
    route: { tallyFormId: string; credentialId: string | null },
): Promise<{ plan: string; keyProOff: boolean; partialsOn: boolean } | null> {
    try {
        const plan = await getTallyKeyProPlan(apiKey);
        if (!plan) return null;

        if (route.credentialId) {
            const credential = await db().tallyCredential.findUnique({
                where: { id: route.credentialId },
                select: { proEnabled: true },
            });
            if (!credential?.proEnabled) return { plan, keyProOff: true, partialsOn: false };
        }

        const form = await getForm(apiKey, route.tallyFormId);
        const partialsOn = Boolean(
            (form as { settings?: { hasPartialSubmissions?: boolean } }).settings?.hasPartialSubmissions,
        );
        return { plan, keyProOff: false, partialsOn };
    } catch {
        return null;
    }
}

/** Turns a form's Pro features on or off for the owner of its saved key. */
export async function setTallyFormPro(
    guildId: string,
    formId: string,
    userId: string,
    enabled: boolean,
): Promise<"updated" | "untracked" | "not-owner" | "key-off"> {
    const route = await db().tallyFormRoute.findUnique({
        where: { tallyFormId_guildId: { tallyFormId: formId, guildId } },
        include: { credential: { select: { ownerId: true, proEnabled: true } } },
    });
    if (!route) return "untracked";
    if (route.credential?.ownerId !== userId) return "not-owner";
    if (enabled && !route.credential.proEnabled) return "key-off";
    await db().tallyFormRoute.update({
        where: { id: route.id },
        data: { proEnabled: enabled, partialsSince: enabled ? new Date() : null },
    });
    return "updated";
}

/** Applies the answer to a Pro prompt; false if this user may not answer it. */
export async function answerTallyProPrompt(input: {
    kind: "key" | "form";
    id: string;
    enabled: boolean;
    userId: string;
    guildId: string | null;
    canManageGuild: boolean;
}): Promise<boolean> {
    const { kind, id, enabled, userId } = input;
    if (kind === "key") {
        const updated = await db().tallyCredential.updateMany({
            where: { id, ownerId: userId },
            data: { proEnabled: enabled },
        });
        return updated.count > 0;
    }

    const route = await db().tallyFormRoute.findUnique({
        where: { id },
        include: { credential: { select: { ownerId: true } } },
    });
    const allowed = route && route.guildId === input.guildId && (route.credential
        ? route.credential.ownerId === userId
        : input.canManageGuild);
    if (!allowed) return false;

    await db().tallyFormRoute.update({
        where: { id },
        data: { proEnabled: enabled, partialsSince: enabled ? new Date() : null },
    });
    return true;
}
