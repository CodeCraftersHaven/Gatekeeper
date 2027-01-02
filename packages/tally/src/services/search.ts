/**
 * Searching a form's responses, live from Tally. Only for holders of a key (typed
 * or saved on their profile) and members approved on a tracked form's saved key.
 */
import { createHash } from "node:crypto";
import { mapTallyAnswers } from "../helpers/answers.js";
import { listSubmissions } from "../requests/submissions/listSubmissions.js";
import type { TallyQaPair, TallyQuestion, TallySubmission } from "../types.js";
import { db } from "./db.js";
import { tallyDestinationChannel } from "./delivery.js";
import { canUseTallyCredential, getSavedTallyApiKey, migrateLegacyTallyKey } from "./keys.js";
import type { TallyActor } from "./permissions.js";

export const TALLY_SEARCH_LIMIT = 20;
const CACHE_MS = 2 * 60_000;

export interface TallySearchCriteria {
    discordId?: string;
    email?: string;
    name?: string;
    text?: string;
}

export interface TallySearchRow {
    id: string;
    submittedAt: string;
    qa: TallyQaPair[];
}

export interface TallySearchMatch extends TallySearchRow {
    /** Keys of the answers that matched; empty when nothing was searched for. */
    matched: Set<string>;
}

/** A tracked form whose saved key the member is approved to use. */
export interface TallyApprovedForm {
    formId: string;
    name: string;
    credentialId: string;
}

export async function listApprovedTallyForms(
    guildId: string,
    actor: TallyActor,
    canViewChannel: (channelId: string) => Promise<boolean>,
): Promise<TallyApprovedForm[]> {
    const routes = await db().tallyFormRoute.findMany({
        where: { guildId },
        include: { credential: { select: { ownerId: true, access: true, allowedUsers: true } } },
        orderBy: { tallyFormId: "asc" },
    });
    const approved = await Promise.all(routes.map(async (route): Promise<TallyApprovedForm[]> => {
        const { credential, credentialId } = route;
        if (!credential || !credentialId || !canUseTallyCredential(credential, actor.userId)) return [];
        if (credential.ownerId !== actor.userId) {
            const channelId = await tallyDestinationChannel(route);
            if (!channelId || !(await canViewChannel(channelId))) return [];
        }
        return [{ formId: route.tallyFormId, name: route.tallyFormName || "Tally form", credentialId }];
    }));
    return approved.flat();
}

export async function listOwnTallyKeyIds(userId: string): Promise<string[]> {
    await migrateLegacyTallyKey(userId);
    const keys = await db().tallyCredential.findMany({
        where: { ownerId: userId },
        orderBy: { nickname: "asc" },
        select: { id: true },
    });
    return keys.map((key) => key.id);
}

/** The saved key behind an approved form, checked again so revoked access takes effect at once. */
export async function getApprovedTallyKey(
    guildId: string,
    formId: string,
    actor: TallyActor,
    canViewChannel: (channelId: string) => Promise<boolean>,
): Promise<string | null> {
    const forms = await listApprovedTallyForms(guildId, actor, canViewChannel);
    const form = forms.find((item) => item.formId === formId);
    return form ? getSavedTallyApiKey(form.credentialId) : null;
}

const cache = new Map<string, Promise<TallySearchRow[]>>();

/** The first completed responses of a form, held in memory for two minutes. */
export function fetchTallySearchRows(apiKey: string, formId: string): Promise<TallySearchRow[]> {
    const key = `${formId}:${createHash("sha256").update(apiKey).digest("hex")}`;
    const cached = cache.get(key);
    if (cached) return cached;

    const rows = listSubmissions(apiKey, formId, { filter: "completed", limit: TALLY_SEARCH_LIMIT }).then((result) =>
        result.submissions.slice(0, TALLY_SEARCH_LIMIT).map((submission) => ({
            id: submission.id,
            submittedAt: submission.submittedAt,
            qa: mapTallyAnswers(
                submission as unknown as TallySubmission,
                result.questions as unknown as TallyQuestion[],
            ),
        })),
    );
    cache.set(key, rows);
    const forget = () => {
        if (cache.get(key) === rows) cache.delete(key);
    };
    setTimeout(forget, CACHE_MS).unref();
    rows.catch(forget);
    return rows;
}

export function clearTallySearchCache(formId: string): void {
    for (const key of cache.keys()) {
        if (key.startsWith(`${formId}:`)) cache.delete(key);
    }
}

const normalize = (value: string) => value.toLowerCase().replace(/\s+/g, " ").trim();

/** The answers matching one criterion; none means the response doesn't match it. */
function matchers({ discordId, email, name, text }: TallySearchCriteria): ((qa: TallyQaPair[]) => TallyQaPair[])[] {
    const list: ((qa: TallyQaPair[]) => TallyQaPair[])[] = [];
    // Accepts a mention too. Hidden fields arrive as JSON, so match the number anywhere.
    const id = discordId?.replace(/\D/g, "");
    if (discordId?.trim()) {
        const exact = new RegExp(`(?<!\\d)${id}(?!\\d)`);
        list.push((qa) => (id ? qa.filter((pair) => exact.test(pair.answer)) : []));
    }
    const address = normalize(email ?? "");
    if (address) {
        list.push((qa) => qa.filter((pair) => normalize(pair.answer).split(/[\s,;:"{}()<>[\]]+/).includes(address)));
    }
    const words = normalize(name ?? "").split(" ").filter(Boolean);
    if (words.length) {
        // Every word has to appear, possibly split across first and last name questions.
        list.push((qa) => {
            const names = qa.filter((pair) => /name/i.test(pair.question));
            const has = (pair: TallyQaPair, word: string) => normalize(pair.answer).includes(word);
            return words.every((word) => names.some((pair) => has(pair, word)))
                ? names.filter((pair) => words.some((word) => has(pair, word)))
                : [];
        });
    }
    const needle = normalize(text ?? "");
    if (needle) list.push((qa) => qa.filter((pair) => normalize(pair.answer).includes(needle)));
    return list;
}

/** Responses matching everything that was filled in; all of them when nothing was. */
export function searchTallyRows(rows: TallySearchRow[], criteria: TallySearchCriteria): TallySearchMatch[] {
    const tests = matchers(criteria);
    return rows.flatMap((row) => {
        const results = tests.map((test) => test(row.qa));
        if (results.some((result) => !result.length)) return [];
        return [{ ...row, matched: new Set(results.flat().map((pair) => pair.key)) }];
    });
}
