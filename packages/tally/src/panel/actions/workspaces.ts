import { createFolder } from "../../requests/folders/createFolder.js";
import { deleteFolder } from "../../requests/folders/deleteFolder.js";
import { listFolders } from "../../requests/folders/listFolders.js";
import { updateFolder } from "../../requests/folders/updateFolder.js";
import { createWorkspace } from "../../requests/workspaces/createWorkspace.js";
import { deleteWorkspace } from "../../requests/workspaces/deleteWorkspace.js";
import { getWorkspace } from "../../requests/workspaces/getWorkspace.js";
import { updateWorkspace } from "../../requests/workspaces/updateWorkspace.js";
import { formatTallyFolderTree, listAllTallyWorkspaces } from "../../services/account.js";
import {
    ask,
    confirmOrStop,
    done,
    pick,
    report,
    TallyStop,
    type TallyCategory,
    type TallyFlow,
    type TallyFlowContext,
} from "../steps.js";

export async function* pickWorkspace(
    ctx: TallyFlowContext,
    title = "Choose a workspace",
): TallyFlow<{ id: string; name: string }> {
    const workspaces = await listAllTallyWorkspaces(ctx.apiKey);
    const id = yield* pick(title, workspaces.map((item) => ({ label: item.name, value: item.id })), "No workspaces.");
    return { id, name: workspaces.find((item) => item.id === id)?.name ?? id };
}

async function* pickFolder(ctx: TallyFlowContext, workspaceId: string) {
    const folders = await listFolders(ctx.apiKey, workspaceId);
    const id: string = yield* pick(
        "Choose a folder",
        folders.map((item) => ({ label: item.name, value: item.id })),
        "That workspace has no folders.",
    );
    const folder = folders.find((item) => item.id === id);
    if (!folder) throw new TallyStop("That folder wasn't found.");
    return { folder, folders };
}

export const workspaceCategory: TallyCategory = {
    id: "workspaces",
    name: "Workspaces & folders",
    description: "Organize your forms.",
    pro: true,
    actions: [
        {
            id: "list",
            label: "List workspaces",
            description: "Names and members",
            async *run(ctx) {
                const workspaces = await listAllTallyWorkspaces(ctx.apiKey);
                return report("## Workspaces", workspaces.map((item) =>
                    `- **${item.name}** (\`${item.id}\`) • ${item.members?.length ?? 0} member(s)`), "No workspaces.");
            },
        },
        {
            id: "show",
            label: "Show a workspace",
            description: "Members, invites and folders",
            async *run(ctx) {
                const item = await getWorkspace(ctx.apiKey, (yield* pickWorkspace(ctx)).id);
                return report(`## ${item.name}`, [
                    `Members: ${item.members?.map((member) => member.fullName).join(", ") || "none"}`,
                    `Pending invites: ${item.invites?.map((invite) => invite.email).join(", ") || "none"}`,
                    `Folders: ${item.folders?.map((folder) => folder.name).join(", ") || "none"}`,
                ], "");
            },
        },
        {
            id: "create",
            label: "Create a workspace",
            description: "A new, empty workspace",
            async *run(ctx) {
                const name = yield* ask("New workspace", "Workspace name");
                await createWorkspace(ctx.apiKey, { name });
                return done(`Created workspace **${name}**.`);
            },
        },
        {
            id: "rename",
            label: "Rename a workspace",
            description: "Change its name",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                const name = yield* ask("Rename workspace", "New name", workspace.name);
                await updateWorkspace(ctx.apiKey, workspace.id, { name });
                return done("Workspace renamed.");
            },
        },
        {
            id: "delete",
            label: "Delete a workspace",
            description: "Also deletes its forms",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                yield* confirmOrStop(`Delete workspace **${workspace.name}**? Its forms are deleted too.`);
                await deleteWorkspace(ctx.apiKey, workspace.id);
                return done("Workspace deleted.");
            },
        },
        {
            id: "folders",
            label: "List folders",
            description: "Folder tree of a workspace",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                const folders = await listFolders(ctx.apiKey, workspace.id);
                return report(`## Folders in ${workspace.name}`, formatTallyFolderTree(folders), "No folders.");
            },
        },
        {
            id: "create-folder",
            label: "Create a folder",
            description: "Optionally inside another",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                const folders = await listFolders(ctx.apiKey, workspace.id);
                const parentId: string = folders.length
                    ? yield* pick("Where should it go?", [
                        { label: "Top level", value: "root" },
                        ...folders.map((item) => ({ label: item.name, value: item.id })),
                    ])
                    : "root";
                const name = yield* ask("New folder", "Folder name");
                await createFolder(ctx.apiKey, workspace.id, { name, ...(parentId === "root" ? {} : { parentId }) });
                return done(`Created folder **${name}**.`);
            },
        },
        {
            id: "update-folder",
            label: "Rename or move a folder",
            description: "Within or between workspaces",
            async *run(ctx): TallyFlow {
                const workspace = yield* pickWorkspace(ctx);
                const { folder, folders } = yield* pickFolder(ctx, workspace.id);
                const change = yield* pick("What should change?", [
                    { label: "Rename", value: "name" },
                    { label: "Move to another folder", value: "parent" },
                    { label: "Move to another workspace", value: "workspace" },
                ]);
                let body: { name?: string; parentId?: string | null; workspaceId?: string };
                if (change === "name") {
                    body = { name: yield* ask("Rename folder", "New name", folder.name) };
                } else if (change === "workspace") {
                    body = { workspaceId: (yield* pickWorkspace(ctx, "Move it to which workspace?")).id };
                } else {
                    const parentId = yield* pick("Move it into", [
                        { label: "Top level", value: "root" },
                        ...folders.filter((item) => item.id !== folder.id).map((item) => ({ label: item.name, value: item.id })),
                    ]);
                    body = { parentId: parentId === "root" ? null : parentId };
                }
                await updateFolder(ctx.apiKey, workspace.id, folder.id, body);
                return done("Folder updated.");
            },
        },
        {
            id: "delete-folder",
            label: "Delete a folder",
            description: "Its forms go to Tally's trash",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                const { folder } = yield* pickFolder(ctx, workspace.id);
                yield* confirmOrStop(`Delete folder **${folder.name}** and its subfolders? Its forms move to Tally's trash.`);
                await deleteFolder(ctx.apiKey, workspace.id, folder.id);
                return done("Folder deleted.");
            },
        },
    ],
};
