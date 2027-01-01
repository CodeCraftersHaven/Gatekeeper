import { getMe } from "../../requests/users/getMe.js";
import {
    findOwnTallyKey,
    removeSavedTallyApiKey,
    saveTallyApiKey,
    setTallyKeyAccess,
    setTallyKeyMember,
    setTallyKeyPro,
    tallyCredentialChoices,
    type TallyKeyAccess,
} from "../../services/keys.js";
import {
    confirm,
    confirmOrStop,
    done,
    form,
    pick,
    report,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";

const ACCESS_OPTIONS = [
    { label: "Only me", value: "owner", description: "Anyone else needs your approval" },
    { label: "Selected members", value: "members", description: "Others need your approval" },
    { label: "Everyone with channel access", value: "everyone", description: "No approval needed" },
];

/** Saves the panel's key if the user goes through with it; returns the new credential ID. */
export async function* saveKeyFlow(ctx: TallyFlowContext): TallyFlow<string> {
    const answers = yield* form(
        "Save this key, encrypted, to your profile",
        [{ id: "nickname", label: "Key nickname", required: true }],
    );
    const nickname = answers.nickname?.trim().slice(0, 40);
    if (!nickname || nickname.startsWith("Legacy key (")) {
        throw new TallyStop("Enter a nickname that doesn't start with `Legacy key (`.");
    }
    const access = (yield* pick("Who can refresh with this key without asking you?", ACCESS_OPTIONS)) as TallyKeyAccess;
    const members: string[] = access === "members"
        ? [yield { type: "user", title: "Choose the first member to allow" }]
        : [];
    const id = await saveTallyApiKey(ctx.profile, ctx.apiKey, nickname, access, members);
    if (ctx.plan !== "FREE" && (yield* confirm(
        `This key is on Tally ${ctx.plan}. Use Pro features with it (unfinished responses and insights)? You'll also be asked for each form.`,
        { yes: "Use Pro features", no: "No thanks" },
    ))) {
        await setTallyKeyPro(ctx.actor.userId, id, true);
    }
    return id;
}

async function* pickKey(ctx: TallyFlowContext): TallyFlow<string> {
    const keys = await tallyCredentialChoices(ctx.actor.userId, "");
    return yield* pick(
        "Choose one of your saved keys",
        keys.map((key) => ({ label: key.name, value: key.value })),
        "You have no saved keys.",
    );
}

async function ownKey(ctx: TallyFlowContext, id: string) {
    const key = await findOwnTallyKey(ctx.actor.userId, id);
    if (!key) throw new TallyStop("That key is no longer saved in your profile.");
    return key;
}

export const keyCategory: TallyCategory = {
    id: "keys",
    name: "My keys",
    description: "Your account, saved keys and who may use them.",
    actions: [
        {
            id: "account",
            label: "Account info",
            description: "Who this key belongs to",
            async *run(ctx) {
                const user = await getMe(ctx.apiKey);
                return done(`## ${user.fullName}\n${user.email}\nPlan: **${ctx.plan}**`);
            },
        },
        {
            id: "save",
            label: "Save this key",
            description: "Store it encrypted under a nickname",
            async *run(ctx) {
                yield* saveKeyFlow(ctx);
                return done("Your key was saved. It is stored encrypted and can never be viewed again.");
            },
        },
        {
            id: "list",
            label: "List saved keys",
            description: "Nicknames and who can use them",
            async *run(ctx) {
                const keys = await tallyCredentialChoices(ctx.actor.userId, "");
                const lines = await Promise.all(keys.map(async ({ name, value }) => {
                    const key = await findOwnTallyKey(ctx.actor.userId, value);
                    const label = ACCESS_OPTIONS.find((item) => item.value === key?.access)?.label ?? "Only me";
                    const members = key?.access === "members"
                        ? ` ${key.allowedUsers.slice(0, 10).map((id) => `<@${id}>`).join(" ")}`
                        : "";
                    return `- **${name}**: ${label}${members}`;
                }));
                return report("## Your saved keys", lines, "You have no saved keys.");
            },
        },
        {
            id: "access",
            label: "Change access",
            description: "Who may use a saved key",
            async *run(ctx) {
                const id = yield* pickKey(ctx);
                const access = (yield* pick("Who can use it without asking you?", ACCESS_OPTIONS)) as TallyKeyAccess;
                await setTallyKeyAccess(ctx.actor.userId, id, access);
                return done("Access updated.");
            },
        },
        {
            id: "add-member",
            label: "Allow a member",
            description: "Add to a key's selected members",
            async *run(ctx) {
                const id = yield* pickKey(ctx);
                const memberId: string = yield { type: "user", title: "Choose the member to allow" };
                await setTallyKeyMember(ctx.actor.userId, id, memberId, true);
                const { access } = await ownKey(ctx, id);
                return done(access === "members"
                    ? "Member allowed."
                    : "Member added. Change access to **Selected members** for this to apply.");
            },
        },
        {
            id: "remove-member",
            label: "Remove a member",
            description: "Take back a member's use of a key",
            async *run(ctx) {
                const id = yield* pickKey(ctx);
                if (!(await ownKey(ctx, id)).allowedUsers.length) return done("No members are on that key.");
                const memberId: string = yield { type: "user", title: "Choose the member to remove" };
                await setTallyKeyMember(ctx.actor.userId, id, memberId, false);
                return done("Member removed.");
            },
        },
        {
            id: "pro",
            label: "Pro features for a key",
            description: "Turn them on or off",
            available: (ctx) => ctx.plan !== "FREE",
            async *run(ctx) {
                const id = yield* pickKey(ctx);
                const enabled = yield* confirm("Use Pro features with this key?", { yes: "Turn on", no: "Turn off" });
                const result = await setTallyKeyPro(ctx.actor.userId, id, enabled);
                if (result === "free") return done("That key's Tally account is on the free plan.");
                if (result === "missing") return done("That key is no longer saved in your profile.");
                return done(`Pro features are ${enabled ? "on" : "off"} for this key.`);
            },
        },
        {
            id: "remove",
            label: "Delete a saved key",
            description: "Forms using it will ask for a key",
            async *run(ctx) {
                const id = yield* pickKey(ctx);
                yield* confirmOrStop("Delete this saved key? Forms using it will ask for a key at each refresh.");
                const removed = await removeSavedTallyApiKey(ctx.actor.userId, id);
                return done(removed ? "The key was deleted." : "That key is no longer saved in your profile.");
            },
        },
    ],
};
