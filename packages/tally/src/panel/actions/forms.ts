import { randomUUID } from "node:crypto";
import { listBlocks } from "../../requests/blocks/listBlocks.js";
import { updateBlocks } from "../../requests/blocks/updateBlocks.js";
import { createForm } from "../../requests/forms/createForm.js";
import { deleteForm } from "../../requests/forms/deleteForm.js";
import { updateForm } from "../../requests/forms/updateForm.js";
import { listQuestions } from "../../requests/questions/listQuestions.js";
import { updateQuestion } from "../../requests/questions/updateQuestion.js";
import type { TallyCreateFormBody, TallyUpdateBlocksBody } from "../../types.js";
import {
    ask,
    confirmOrStop,
    done,
    fetchTallyForms,
    form,
    pick,
    pickForm,
    report,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
} from "../steps.js";

const MAX_BLOCKS_BYTES = 1_000_000;

/** A form title followed by one required short-text question per line. */
export function buildTallyBlocks(title: string, questions: string[]): TallyCreateFormBody["blocks"] {
    const block = (type: string, groupUuid: string, groupType: string, payload: object) =>
        ({ uuid: randomUUID(), type, groupUuid, groupType, payload });
    const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return [
        block("FORM_TITLE", randomUUID(), "FORM_TITLE", { title, html: escape(title) }),
        ...questions.flatMap((question) => [
            block("TITLE", randomUUID(), "QUESTION", { html: escape(question) }),
            block("INPUT_TEXT", randomUUID(), "INPUT_TEXT", { isRequired: true }),
        ]),
    ] as unknown as TallyCreateFormBody["blocks"];
}

/** Accepts the JSON from "Download blocks", or a bare array of blocks. */
async function readBlocksFile(url: string): Promise<TallyUpdateBlocksBody> {
    const response = await fetch(url);
    if (!response.ok) throw new TallyStop("I couldn't download that file.");
    const text = await response.text();
    if (text.length > MAX_BLOCKS_BYTES) throw new TallyStop("That file is larger than 1 MB.");

    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        throw new TallyStop("That file isn't valid JSON.");
    }
    const { blocks, settings } = (Array.isArray(value) ? { blocks: value } : value ?? {}) as Partial<TallyUpdateBlocksBody>;
    if (!Array.isArray(blocks) || !blocks.length) throw new TallyStop("The file has no `blocks` list.");
    return { blocks, ...(settings ? { settings } : {}) };
}

export const formCategory: TallyCategory = {
    id: "forms",
    name: "My forms",
    description: "Forms, questions and blocks in your Tally account.",
    actions: [
        {
            id: "list",
            label: "List forms",
            description: "Every form this key can see",
            async *run(ctx) {
                const forms = await fetchTallyForms(ctx.apiKey);
                return report("## Your forms", forms.map((item) =>
                    `- **${item.name || "Untitled"}** (\`${item.id}\`) • ${item.status} • ${item.numberOfSubmissions} response(s)`), "No forms.");
            },
        },
        {
            id: "view",
            label: "View a form",
            description: "Status, link and response count",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                return done([
                    `## ${item.name || "Untitled"}`,
                    `https://tally.so/r/${item.id}`,
                    `Status: **${item.status}**${item.isClosed ? " (closed)" : ""}`,
                    `Responses: **${item.numberOfSubmissions}**`,
                    `Created: <t:${Math.floor(Date.parse(item.createdAt) / 1000)}:D>`,
                ].join("\n"));
            },
        },
        {
            id: "create",
            label: "Create a form",
            description: "A title and short-answer questions",
            async *run(ctx) {
                const answers = yield* form("New form", [
                    { id: "title", label: "Form title", required: true },
                    { id: "questions", label: "Questions, one per line", required: true, paragraph: true },
                ]);
                const title = answers.title?.trim();
                const questions = (answers.questions ?? "").split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 100);
                if (!title || !questions.length) return done("A title and at least one question are needed.");
                const status = (yield* pick("Publish it now?", [
                    { label: "Save as draft", value: "DRAFT" },
                    { label: "Publish", value: "PUBLISHED" },
                ])) as "DRAFT" | "PUBLISHED";
                const created = await createForm(ctx.apiKey, { status, blocks: buildTallyBlocks(title, questions) });
                return done(`Created **${title}**: https://tally.so/forms/${created.id}/edit`);
            },
        },
        {
            id: "update",
            label: "Rename or publish a form",
            description: "Change its name or status",
            async *run(ctx): TallyFlow {
                const item = yield* pickForm(ctx);
                const change = yield* pick("What should change?", [
                    { label: "Rename", value: "name" },
                    { label: "Publish", value: "PUBLISHED" },
                    { label: "Move back to draft", value: "DRAFT" },
                ]);
                const body = change === "name"
                    ? { name: yield* ask("Rename form", "New name", item.name) }
                    : { status: change as "DRAFT" | "PUBLISHED" };
                await updateForm(ctx.apiKey, item.id, body);
                return done("Form updated.");
            },
        },
        {
            id: "delete",
            label: "Delete a form",
            description: "Move it to Tally's trash",
            async *run(ctx) {
                const item = yield* pickForm(ctx, "Which form should be deleted?");
                yield* confirmOrStop(`Delete **${item.name || item.id}**? It will stop accepting responses.`);
                await deleteForm(ctx.apiKey, item.id);
                return done("Form deleted.");
            },
        },
        {
            id: "questions",
            label: "List questions",
            description: "Questions and response counts",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                const { questions } = await listQuestions(ctx.apiKey, item.id);
                return report(`## ${item.name}`, questions.map((question) =>
                    `- ${question.title} • ${question.type} • ${question.numberOfResponses} response(s)`), "No questions.");
            },
        },
        {
            id: "rename-question",
            label: "Rename a question",
            description: "Change a question's title",
            async *run(ctx): TallyFlow {
                const item = yield* pickForm(ctx);
                const { questions } = await listQuestions(ctx.apiKey, item.id);
                const id = yield* pick(
                    "Choose a question",
                    questions.map((question) => ({ label: question.title || "Untitled", value: question.id })),
                    "That form has no questions.",
                );
                const title = yield* ask("Rename question", "New title", questions.find((question) => question.id === id)?.title);
                await updateQuestion(ctx.apiKey, item.id, id, { title });
                return done("Question renamed.");
            },
        },
        {
            id: "blocks",
            label: "Download blocks",
            description: "The form's structure as JSON",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                const blocks = await listBlocks(ctx.apiKey, item.id);
                return done(`Blocks of **${item.name}**. Edit the file and upload it with **Replace blocks**.`, {
                    name: `${item.id}-blocks.json`,
                    content: JSON.stringify(blocks, null, 2),
                });
            },
        },
        {
            id: "update-blocks",
            label: "Replace blocks",
            description: "Upload edited blocks JSON",
            async *run(ctx) {
                const item = yield* pickForm(ctx);
                const answers = yield* form("Upload blocks JSON", [{ id: "file", label: "Blocks JSON file", required: true, file: true }]);
                const body = await readBlocksFile(answers.file ?? "");
                yield* confirmOrStop(`Replace every block in **${item.name}** with the ${body.blocks.length} in your file?`);
                await updateBlocks(ctx.apiKey, item.id, body);
                return done("Blocks replaced.");
            },
        },
    ],
};
