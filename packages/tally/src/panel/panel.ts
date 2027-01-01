/**
 * Sessions of the `/tally` panel. The API key lives only in this memory, for at
 * most 15 minutes, and is never stored or returned unless the user saves it.
 */
import { randomUUID } from "node:crypto";
import { TALLY_API_KEY_INSTRUCTIONS, verifyTallyApiKey } from "../helpers/forms.js";
import { fetchTallyPlan } from "../helpers/plan.js";
import { isTallyUnauthorizedError } from "../http.js";
import { describeTallyError } from "../services/errors.js";
import { migrateLegacyTallyKey } from "../services/keys.js";
import type { TallyActor } from "../services/permissions.js";
import type { TallyPlan } from "../types.js";
import { formCategory } from "./actions/forms.js";
import { insightCategory } from "./actions/insights.js";
import { keyCategory } from "./actions/keys.js";
import { serverCategory } from "./actions/server.js";
import { submissionCategory } from "./actions/submissions.js";
import { teamCategory } from "./actions/team.js";
import { webhookCategory } from "./actions/webhooks.js";
import { workspaceCategory } from "./actions/workspaces.js";
import {
    done,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
    type TallyHost,
    type TallyOption,
    type TallyStep,
} from "./steps.js";

const SESSION_MS = 15 * 60_000;

export const TALLY_CATEGORIES = [
    serverCategory,
    keyCategory,
    formCategory,
    submissionCategory,
    insightCategory,
    workspaceCategory,
    teamCategory,
    webhookCategory,
];

/** What the bot knows about the member behind an interaction. */
export interface TallyPanelCaller {
    guildId: string;
    actor: TallyActor;
    host: TallyHost;
}

export type TallyPanelInput =
    | { type: "home" }
    | { type: "action"; category: string; action: string }
    | { type: "answer"; value: unknown }
    | { type: "page"; delta: number };

export type TallyPanelCategory = { id: string; name: string; description: string; options: TallyOption[] };

export type TallyPanelView = { token: string; seq: number; plan: TallyPlan; keyless: boolean } & (
    | { categories: TallyPanelCategory[] }
    | { step: TallyStep }
);

interface Session {
    context: TallyFlowContext;
    expiresAt: number;
    /** Changes with every view, so controls from an older one are ignored. */
    seq: number;
    flow?: TallyFlow;
    step?: TallyStep;
    busy: boolean;
}

const sessions = new Map<string, Session>();

function find(token: string, userId: string, guildId: string): Session | null {
    const session = sessions.get(token);
    if (!session || session.expiresAt <= Date.now()) {
        sessions.delete(token);
        return null;
    }
    return session.context.actor.userId === userId && session.context.guildId === guildId ? session : null;
}

function isHidden(category: TallyCategory, context: TallyFlowContext): boolean {
    return Boolean(
        (category.pro && context.plan === "FREE") || (category.ownerOnly && !context.actor.isBotOwner),
    );
}

async function view(token: string, session: Session): Promise<TallyPanelView> {
    const base = { token, seq: session.seq, plan: session.context.plan, keyless: !session.context.apiKey };
    if (session.step) return { ...base, step: session.step };

    const categories: TallyPanelCategory[] = [];
    for (const category of TALLY_CATEGORIES) {
        if (isHidden(category, session.context)) continue;
        const options: TallyOption[] = [];
        for (const action of category.actions) {
            if (!session.context.apiKey && !action.keyless) continue;
            if (action.available && !(await action.available(session.context))) continue;
            options.push({ label: action.label, value: action.id, description: action.description });
        }
        if (options.length) {
            categories.push({ id: category.id, name: category.name, description: category.description, options });
        }
    }
    return { ...base, categories };
}

/** Runs the current flow up to its next question. */
async function advance(session: Session, flow: TallyFlow, answer?: unknown): Promise<void> {
    try {
        const result = await flow.next(answer);
        session.step = result.value;
        if (result.done) delete session.flow;
    } catch (error) {
        delete session.flow;
        session.step = done(error instanceof TallyStop ? error.message : describeTallyError(error));
    }
}

/** Checks the key with Tally and starts a panel; without a key, only keyless actions are offered. */
export async function openTallyPanel(
    input: TallyPanelCaller & { apiKey: string; profile: TallyFlowContext["profile"] },
): Promise<TallyPanelView | { error: string }> {
    const apiKey = input.apiKey.trim();
    let plan: TallyPlan = "FREE";
    try {
        if (apiKey) {
            await verifyTallyApiKey(apiKey);
            plan = await fetchTallyPlan(apiKey);
            await migrateLegacyTallyKey(input.actor.userId);
        }
    } catch (error) {
        const rejected = isTallyUnauthorizedError(error);
        const reason = rejected ? "Tally rejected that API key." : describeTallyError(error);
        return { error: `${reason} Your key was not saved.${rejected ? `\n\n${TALLY_API_KEY_INSTRUCTIONS}` : ""}` };
    }

    const token = randomUUID();
    const session: Session = {
        context: { apiKey, plan, guildId: input.guildId, actor: input.actor, host: input.host, profile: input.profile },
        expiresAt: Date.now() + SESSION_MS,
        seq: 0,
        busy: false,
    };
    sessions.set(token, session);
    setTimeout(() => sessions.delete(token), SESSION_MS).unref();
    return view(token, session);
}

/** The question currently shown, for opening its modal. */
export function peekTallyPanel(token: string, seq: number, userId: string, guildId: string): TallyStep | null {
    const session = find(token, userId, guildId);
    return session && session.seq === seq && !session.busy ? session.step ?? null : null;
}

/** Applies one interaction; null if the panel expired or the control is out of date. */
export async function useTallyPanel(
    token: string,
    seq: number,
    input: TallyPanelInput,
    caller: TallyPanelCaller,
): Promise<TallyPanelView | null> {
    const session = find(token, caller.actor.userId, caller.guildId);
    if (!session || session.busy || session.seq !== seq) return null;

    session.busy = true;
    try {
        session.context.actor = caller.actor;
        session.context.host = caller.host;

        if (input.type === "home") {
            delete session.flow;
            delete session.step;
        } else if (input.type === "page") {
            if (session.step?.type !== "pick") return null;
            const last = Math.ceil(session.step.options.length / 25) - 1;
            session.step = { ...session.step, page: Math.min(last, Math.max(0, session.step.page + input.delta)) };
        } else if (input.type === "action") {
            const category = TALLY_CATEGORIES.find((item) => item.id === input.category);
            const action = category?.actions.find((item) => item.id === input.action);
            if (!category || !action || isHidden(category, session.context)) return null;
            if (!session.context.apiKey && !action.keyless) return null;
            if (action.available && !(await action.available(session.context))) return null;
            session.flow = action.run(session.context);
            delete session.step;
            await advance(session, session.flow);
        } else {
            if (!session.flow) return null;
            await advance(session, session.flow, input.value);
        }
        session.seq += 1;
        return await view(token, session);
    } finally {
        session.busy = false;
    }
}
