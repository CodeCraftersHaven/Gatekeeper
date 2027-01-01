import { mapTallyAnswers } from "../../helpers/answers.js";
import { deleteSubmission } from "../../requests/submissions/deleteSubmission.js";
import { getSubmission } from "../../requests/submissions/getSubmission.js";
import { listSubmissions } from "../../requests/submissions/listSubmissions.js";
import {
    confirmOrStop,
    done,
    pick,
    pickForm,
    report,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";

const when = (value: string) => `<t:${Math.floor(Date.parse(value) / 1000)}:f>`;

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

export const submissionCategory: TallyCategory = {
    id: "submissions",
    name: "Submissions",
    description: "Read and delete responses.",
    actions: [
        {
            id: "list",
            label: "List responses",
            description: "The latest 20",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                const filter = ctx.plan === "FREE"
                    ? "completed"
                    : (yield* pick("Which responses?", [
                        { label: "Completed", value: "completed" },
                        { label: "Unfinished", value: "partial" },
                        { label: "All", value: "all" },
                    ])) as "completed" | "partial" | "all";
                const result = await listSubmissions(ctx.apiKey, item.id, { filter, limit: 20 });
                return report(`## ${item.name}`, result.submissions.map((submission) =>
                    `- \`${submission.id}\` • ${when(submission.submittedAt)}${submission.isCompleted ? "" : " • unfinished"}`), "No responses.");
            },
        },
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
                return done("Response deleted.");
            },
        },
    ],
};
