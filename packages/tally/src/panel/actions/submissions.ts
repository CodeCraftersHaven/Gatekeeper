import { mapTallyAnswers } from "../../helpers/answers.js";
import { deleteSubmission } from "../../requests/submissions/deleteSubmission.js";
import { getSubmission } from "../../requests/submissions/getSubmission.js";
import { listSubmissions } from "../../requests/submissions/listSubmissions.js";
import { describeTallyError } from "../../services/errors.js";
import { findOwnTallyKey, getSavedTallyApiKey } from "../../services/keys.js";
import { findTallyPosts, listStoredTallyResponses, listVisibleTallyForms, postTallyResponse } from "../../services/posts.js";
import {
    clearTallySearchCache,
    fetchTallySearchRows,
    getApprovedTallyKey,
    listApprovedTallyForms,
    listOwnTallyKeyIds,
    searchTallyRows,
    TALLY_SEARCH_LIMIT,
} from "../../services/search.js";
import {
    confirmOrStop,
    done,
    fetchTallyForms,
    form,
    pick,
    pickForm,
    report,
    type TallyAction,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";

const when = (value: string) => `<t:${Math.floor(Date.parse(value) / 1000)}:f>`;
const line = (id: string, date: string, unfinished: boolean) =>
    `- \`${id}\` • ${when(date)}${unfinished ? " • unfinished" : ""}`;

/** One of a form's latest responses. */
async function* pickSubmission(ctx: TallyFlowContext): TallyFlow<{ formId: string; submissionId: string }> {
    const item = yield* pickForm(ctx);
    const { submissions, questions } = await listSubmissions(ctx.apiKey, item.id, { limit: 50 });
    const submissionId = yield* pick(
        "Choose a response",
        submissions.map((submission) => ({
            label: `${submission.submittedAt.slice(0, 16).replace("T", " ")} UTC • ${submission.id}`,
            value: submission.id,
            description: mapTallyAnswers(submission, questions)[0]?.answer || "No answers",
        })),
        "That form has no responses.",
    );
    return { formId: item.id, submissionId };
}

interface SearchableForm {
    formId: string;
    name: string;
    source: string;
    apiKey: () => Promise<string | null>;
}

/** Forms from the typed key, then the member's saved keys, then keys they're approved on. */
async function listSearchableForms(ctx: TallyFlowContext): Promise<{ forms: SearchableForm[]; failed: boolean }> {
    const forms = new Map<string, SearchableForm>();
    let failed = false;
    const addFrom = async (source: string, getKey: () => Promise<string | null>) => {
        try {
            const apiKey = await getKey();
            if (!apiKey) return;
            for (const item of await fetchTallyForms(apiKey)) {
                if (forms.has(item.id)) continue;
                forms.set(item.id, { formId: item.id, name: item.name || "Untitled", source, apiKey: getKey });
            }
        } catch {
            failed = true;
        }
    };

    if (ctx.apiKey) await addFrom("this panel's key", async () => ctx.apiKey);
    for (const id of await listOwnTallyKeyIds(ctx.actor.userId)) {
        await addFrom("your saved key", async () =>
            (await findOwnTallyKey(ctx.actor.userId, id)) ? getSavedTallyApiKey(id) : null,
        );
    }
    for (const route of await listApprovedTallyForms(ctx.guildId, ctx.actor, ctx.host.canViewChannel)) {
        if (forms.has(route.formId)) continue;
        forms.set(route.formId, {
            formId: route.formId,
            name: route.name,
            source: "approved for you",
            apiKey: () => getApprovedTallyKey(ctx.guildId, route.formId, ctx.actor, ctx.host.canViewChannel),
        });
    }
    return { forms: [...forms.values()], failed };
}

const searchAction: TallyAction = {
    id: "search",
    label: "Search responses",
    description: `Private; the first ${TALLY_SEARCH_LIMIT} per form`,
    keyless: true,
    async available(ctx) {
        if (ctx.apiKey) return true;
        if ((await listOwnTallyKeyIds(ctx.actor.userId)).length) return true;
        return (await listApprovedTallyForms(ctx.guildId, ctx.actor, ctx.host.canViewChannel)).length > 0;
    },
    async *run(ctx) {
        const { forms, failed } = await listSearchableForms(ctx);
        const formId = yield* pick(
            "Choose a form to search",
            forms.map((item) => ({ label: item.name, value: item.formId, description: `${item.formId} • ${item.source}` })),
            failed ? "Your Tally forms couldn't be read. Check your key and try again." : "There are no forms you can search.",
        );
        const chosen = forms.find((item) => item.formId === formId);
        if (!chosen) return done("That form wasn't found.");

        const answers = yield* form("Search (leave empty for all)", [
            { id: "discordId", label: "Discord user ID" },
            { id: "email", label: "Email" },
            { id: "name", label: "Name" },
            { id: "text", label: "Any answer contains" },
        ]);
        // Fetched after the form is answered, in case access changed while it was open.
        const apiKey = await chosen.apiKey();
        if (!apiKey) return done("You no longer have access to that form.");

        const rows = await fetchTallySearchRows(apiKey, formId);
        const matches = searchTallyRows(rows, answers);
        return report(
            `## ${chosen.name}\n${matches.length} of ${rows.length} responses (first ${TALLY_SEARCH_LIMIT} completed at most)`,
            matches.map((match) => [
                `\n**Response \`${match.id}\`** • ${match.submittedAt.slice(0, 16).replace("T", " ")} UTC`,
                ...match.qa.map((pair) =>
                    `${match.matched.has(pair.key) ? "🔎 " : ""}**${pair.question}**: ${pair.answer || "_No answer_"}`,
                ),
            ].join("\n")),
            "No responses match.",
        );
    },
};

export const submissionCategory: TallyCategory = {
    id: "submissions",
    name: "Submissions",
    description: "Read and delete responses.",
    actions: [
        {
            id: "list",
            label: "List responses",
            description: "The latest 20",
            keyless: true,
            async *run(ctx) {
                const own = ctx.apiKey ? await fetchTallyForms(ctx.apiKey) : [];
                const shared = (await listVisibleTallyForms(ctx.guildId, ctx.actor, ctx.host.canViewChannel))
                    .filter((route) => !own.some((item) => item.id === route.formId));
                const formId = yield* pick(
                    "Choose a form",
                    [
                        ...own.map((item) => ({ label: item.name || "Untitled", value: item.id, description: `${item.id} • ${item.status}` })),
                        ...shared.map((route) => ({ label: route.name, value: route.formId, description: `${route.formId} • posted in this server` })),
                    ],
                    "There are no forms you can see here.",
                );
                const ownForm = own.find((item) => item.id === formId);
                const sharedForm = shared.find((route) => route.formId === formId);

                let title: string;
                let rows: { id: string; line: string }[];
                if (ownForm) {
                    const filter = ctx.plan === "FREE"
                        ? "completed"
                        : (yield* pick("Which responses?", [
                            { label: "Completed", value: "completed" },
                            { label: "Unfinished", value: "partial" },
                            { label: "All", value: "all" },
                        ])) as "completed" | "partial" | "all";
                    const result = await listSubmissions(ctx.apiKey, formId, { filter, limit: 20 });
                    title = `## ${ownForm.name}`;
                    rows = result.submissions.slice(0, 20).map((submission) => ({
                        id: submission.id,
                        line: line(submission.id, submission.submittedAt, !submission.isCompleted),
                    }));
                } else if (sharedForm) {
                    title = `## ${sharedForm.name}`;
                    rows = (await listStoredTallyResponses(ctx.guildId, formId)).map((item) => ({
                        id: item.submissionId,
                        line: line(item.submissionId, item.createdAt.toISOString(), item.isPartial),
                    }));
                } else {
                    return done("That form wasn't found.");
                }

                const lines = rows.map((row) => row.line);
                const ids = rows.map((row) => row.id);
                const posts = ids.length ? await findTallyPosts(ctx.guildId, formId, ids, ctx.host) : null;
                if (!posts) return report(title, lines, "No responses.");

                let notice = "";
                while (true) {
                    const chosen: string = yield {
                        type: "responses",
                        text: `${title}\n${lines.join("\n")}\n-# Link buttons open the post. Blue buttons post the response in this form's channel, asking its tracker first if needed.${notice}`,
                        responses: ids.map((id) => ({ id, url: posts.get(id) ?? null })),
                    };
                    if (!posts.has(chosen)) continue;
                    try {
                        const result = await postTallyResponse(
                            { guildId: ctx.guildId, formId, submissionId: chosen, apiKey: ctx.apiKey, actor: ctx.actor },
                            ctx.host,
                        );
                        if ("url" in result) {
                            posts.set(chosen, result.url);
                            notice = `\n\n\`${chosen}\` is posted: ${result.url}`;
                        } else {
                            const approver = result.pending ? `<@${result.pending}>` : "an admin";
                            notice = `\n\nWaiting for ${approver} to approve \`${chosen}\`. The link will appear in the form's channel.`;
                        }
                    } catch (error) {
                        notice = `\n\nCouldn't post \`${chosen}\`: ${describeTallyError(error)}`;
                    }
                }
            },
        },
        searchAction,
        {
            id: "view",
            label: "View a response",
            description: "Every question and answer",
            async *run(ctx) {
                const { formId, submissionId } = yield* pickSubmission(ctx);
                const { submission, questions } = await getSubmission(ctx.apiKey, formId, submissionId);
                return report(
                    `## Response \`${submissionId}\``,
                    mapTallyAnswers(submission, questions).map((pair) => `**${pair.question}**\n${pair.answer || "_No answer_"}`),
                    "No answers.",
                );
            },
        },
        {
            id: "delete",
            label: "Delete a response",
            description: "Permanently remove it from Tally",
            async *run(ctx) {
                const { formId, submissionId } = yield* pickSubmission(ctx);
                yield* confirmOrStop(`Permanently delete response \`${submissionId}\`?`);
                await deleteSubmission(ctx.apiKey, formId, submissionId);
                clearTallySearchCache(formId);
                return done("Response deleted.");
            },
        },
    ],
};
