/**
 * The building blocks of the `/tally` panel. A flow is an async generator that
 * yields what to ask the user and receives the answer; the bot only draws steps.
 */
import { listForms } from "../requests/forms/listForms.js";
import type { TallyActor } from "../services/permissions.js";
import type { TallyPostHost } from "../services/posts.js";
import type { TallyFormSummary, TallyPlan } from "../types.js";

export interface TallyOption {
    label: string;
    value: string;
    description?: string;
}

export interface TallyField {
    id: string;
    label: string;
    required?: boolean;
    paragraph?: boolean;
    value?: string;
    /** A file upload; the answer is the uploaded file's URL. */
    file?: boolean;
}

export type TallyStep =
    | { type: "pick"; title: string; options: TallyOption[]; page: number }
    /** `channelIds` null means any text channel; `skip` answers null. */
    | { type: "channel"; title: string; channelIds: string[] | null; skip?: string }
    | { type: "user"; title: string }
    /** Response IDs with their post's link; answering with an ID posts that response. */
    | { type: "responses"; text: string; responses: { id: string; url: string | null }[] }
    | { type: "form"; title: string; fields: TallyField[] }
    | { type: "confirm"; title: string; yes: string; no: string; danger: boolean }
    | { type: "done"; text: string; file?: { name: string; content: string } };

/** What the bot provides for things only Discord knows. */
export interface TallyHost extends TallyPostHost {
    publishPanel(routeId: string, channelId: string): Promise<void>;
}

export interface TallyFlowContext {
    guildId: string;
    /** The key the panel was opened with; held in memory only. Empty if opened without one. */
    apiKey: string;
    plan: TallyPlan;
    profile: { id: string; username: string; avatar: string | null };
    /** Refreshed on every interaction. */
    actor: TallyActor;
    host: TallyHost;
}

export type TallyDone = Extract<TallyStep, { type: "done" }>;
export type TallyFlow<T = TallyDone> = AsyncGenerator<TallyStep, T, any>;

export interface TallyAction {
    id: string;
    label: string;
    description: string;
    /** Hides the action when false. */
    available?: (ctx: TallyFlowContext) => boolean | Promise<boolean>;
    /** Also offered on a panel opened without an API key. */
    keyless?: boolean;
    run: (ctx: TallyFlowContext) => TallyFlow;
}

export interface TallyCategory {
    id: string;
    name: string;
    description: string;
    pro?: boolean;
    ownerOnly?: boolean;
    actions: TallyAction[];
}

/** Ends a flow early with a message. */
export class TallyStop extends Error {}

const MESSAGE_LIMIT = 3_500;

export function done(text: string, file?: { name: string; content: string }): TallyDone {
    return { type: "done", text, ...(file ? { file } : {}) };
}

/** A list as a message, moved to a file when it is too long for one. */
export function report(title: string, lines: string[], empty: string): TallyDone {
    const text = lines.join("\n") || empty;
    if (title.length + text.length <= MESSAGE_LIMIT) return done(`${title}\n${text}`);
    return done(`${title}\nThe full list is attached.`, { name: "tally.txt", content: text });
}

export async function* pick(title: string, options: TallyOption[], empty = "There is nothing to choose."): TallyFlow<string> {
    if (!options.length) throw new TallyStop(empty);
    return yield { type: "pick", title, options, page: 0 };
}

export async function* form(title: string, fields: TallyField[]): TallyFlow<Record<string, string>> {
    return yield { type: "form", title, fields };
}

/** A single required text answer. */
export async function* ask(title: string, label: string, value?: string): TallyFlow<string> {
    const answers = yield* form(title, [{ id: "value", label, required: true, ...(value ? { value } : {}) }]);
    const answer = answers.value?.trim();
    if (!answer) throw new TallyStop("Nothing was entered.");
    return answer;
}

export async function* confirm(
    title: string,
    { yes = "Confirm", no = "Cancel", danger = false } = {},
): TallyFlow<boolean> {
    return yield { type: "confirm", title, yes, no, danger };
}

/** For destructive actions: ends the flow unless the user confirms. */
export async function* confirmOrStop(title: string): TallyFlow<void> {
    if (!(yield* confirm(title, { danger: true }))) throw new TallyStop("Cancelled. Nothing was changed.");
}

export async function fetchTallyForms(apiKey: string): Promise<TallyFormSummary[]> {
    const forms: TallyFormSummary[] = [];
    for (let page = 1; page <= 4; page += 1) {
        const result = await listForms(apiKey, { page, limit: 500 });
        forms.push(...result.items ?? []);
        if (!result.hasMore) break;
    }
    return forms;
}

export async function* pickForm(ctx: TallyFlowContext, title = "Choose a form"): TallyFlow<TallyFormSummary> {
    const forms = await fetchTallyForms(ctx.apiKey);
    const id = yield* pick(
        title,
        forms.map((item) => ({ label: item.name || "Untitled", value: item.id, description: `${item.id} • ${item.status}` })),
        "This key has no forms.",
    );
    const chosen = forms.find((item) => item.id === id);
    if (!chosen) throw new TallyStop("That form wasn't found.");
    return chosen;
}
