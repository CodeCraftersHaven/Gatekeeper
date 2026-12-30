import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import type { PrismaClient } from "@gatekeeper/database";
import { createTallyClient, fetchTallyPlan } from "./tallyClient.js";

export function canUseTallyCredential(
    credential: { ownerId: string; access: string; allowedUsers: string[] },
    userId: string,
): boolean {
    return credential.ownerId === userId ||
        credential.access === "everyone" ||
        (credential.access === "members" && credential.allowedUsers.includes(userId));
}

function proButtons(kind: "key" | "form", id: string) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`tally-pro/${kind}/${id}/yes`).setLabel("Use Pro features").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`tally-pro/${kind}/${id}/no`).setLabel("No thanks").setStyle(ButtonStyle.Secondary),
    );
}

/** Asked after a key is saved. Returns nothing for free plans. */
export async function tallyKeyProPrompt(apiKey: string, credentialId: string) {
    let plan;
    try {
        plan = await fetchTallyPlan(apiKey);
    } catch {
        return null;
    }
    if (plan === "FREE") return null;

    return {
        text: `This key is on Tally ${plan}. Use Pro features with it (unfinished responses, insights, workspaces and team tools)? You'll also be asked for each form.`,
        components: [proButtons("key", credentialId)],
    };
}

/** Asked after a form is registered. Free plans, and keys that declined Pro, are not asked. */
export async function tallyFormProPrompt(
    prisma: PrismaClient,
    apiKey: string,
    route: { id: string; tallyFormId: string; credentialId: string | null },
) {
    try {
        const plan = await fetchTallyPlan(apiKey);
        if (plan === "FREE") return null;

        if (route.credentialId) {
            const credential = await prisma.tallyCredential.findUnique({
                where: { id: route.credentialId },
                select: { proEnabled: true },
            });
            if (!credential?.proEnabled) {
                return {
                    text: `This key is on Tally ${plan}, but Pro features are off for it. Turn them on with \`/tally-key pro\`, then run \`/tally set-form\` again.`,
                    components: [],
                };
            }
        }

        const form = await createTallyClient(apiKey).getForm(route.tallyFormId);
        const partialsHint = (form as { settings?: { hasPartialSubmissions?: boolean } }).settings?.hasPartialSubmissions
            ? ""
            : " Also turn on **Partial submissions** in this form's Tally settings, or there will be no unfinished responses to show.";

        return {
            text: `Use Tally ${plan} features for this form? Unfinished responses will post here, marked as unfinished.${partialsHint}`,
            components: [proButtons("form", route.id)],
        };
    } catch {
        return null;
    }
}
