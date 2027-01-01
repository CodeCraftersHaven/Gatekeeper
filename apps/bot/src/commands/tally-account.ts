import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, AutocompleteInteraction, MessageFlags } from "discord.js";
import {
    cancelInvite,
    clearTallyAccountChoices,
    createFolder,
    createInvites,
    createWorkspace,
    deleteFolder,
    deleteWorkspace,
    describeTallyError,
    formatTallyFolderTree,
    getTallyAccountChoices,
    getTallyAccountKey,
    getTallyOrganizationId,
    getWorkspace,
    listAllTallyWorkspaces,
    listFolders,
    listInvites,
    listOrganizationUsers,
    removeOrganizationUser,
    tallyCredentialChoices,
    updateFolder,
    updateWorkspace,
    type TallyAccountItem,
} from "@gatekeeper/tally-api";
import { buildTallyConfirmation } from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

function idOption(name: string, description: string, kind: TallyAccountItem, required = true) {
    return {
        name,
        description,
        type: ApplicationCommandOptionType.String as const,
        required,
        autocomplete: true as const,
        command: {
            onEvent: [],
            async execute(ctx: AutocompleteInteraction) {
                const workspaceId = kind === "folder"
                    ? (name === "parent" && ctx.options.getString("to_workspace")) || ctx.options.getString("workspace") || ""
                    : "";
                return ctx.respond(await getTallyAccountChoices({
                    userId: ctx.user.id,
                    keyId: ctx.options.getString("key") ?? "",
                    kind,
                    workspaceId,
                    search: String(ctx.options.getFocused()),
                }));
            },
        },
    };
}

const keyOption = {
    name: "key",
    description: "Your saved key with Pro features on",
    type: ApplicationCommandOptionType.String as const,
    required: true,
    autocomplete: true as const,
    command: {
        onEvent: [],
        async execute(ctx: AutocompleteInteraction) {
            return ctx.respond(await tallyCredentialChoices(ctx.user.id, ctx.options.getFocused(), { proOnly: true }));
        },
    },
};

function textOption(name: string, description: string, required = true) {
    return { name, description, type: ApplicationCommandOptionType.String as const, required, max_length: 100 };
}

function subcommand(name: string, description: string, ...options: any[]) {
    return { name, description, type: ApplicationCommandOptionType.Subcommand as const, options: [keyOption, ...options] };
}

const workspaceOption = idOption("workspace", "Workspace", "workspace");

function list(lines: string[], empty: string): string {
    const text = lines.join("\n") || empty;
    return text.length > 1_900 ? `${text.slice(0, 1_899)}…` : text;
}

export default commandModule({
    type: CommandType.Slash,
    name: "tally-account",
    description: "Manage your Tally workspaces, folders and team (Pro).",
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
        }),
    ],
    options: [
        {
            name: "workspace",
            description: "Your Tally workspaces.",
            type: ApplicationCommandOptionType.SubcommandGroup,
            options: [
                subcommand("list", "List workspaces."),
                subcommand("show", "Show one workspace.", workspaceOption),
                subcommand("create", "Create a workspace.", textOption("name", "Workspace name")),
                subcommand("rename", "Rename a workspace.", workspaceOption, textOption("name", "New name")),
                subcommand("delete", "Delete a workspace and its forms.", workspaceOption),
            ],
        },
        {
            name: "folder",
            description: "Folders in a workspace.",
            type: ApplicationCommandOptionType.SubcommandGroup,
            options: [
                subcommand("list", "List folders.", workspaceOption),
                subcommand(
                    "create",
                    "Create a folder.",
                    workspaceOption,
                    textOption("name", "Folder name"),
                    idOption("parent", "Parent folder", "folder", false),
                ),
                subcommand(
                    "update",
                    "Rename or move a folder.",
                    workspaceOption,
                    idOption("folder", "Folder", "folder"),
                    textOption("name", "New name", false),
                    idOption("to_workspace", "Move to another workspace", "workspace", false),
                    idOption("parent", "Move into this folder", "folder", false),
                    {
                        name: "move_to_root",
                        description: "Move out of its parent folder",
                        type: ApplicationCommandOptionType.Boolean as const,
                        required: false,
                    },
                ),
                subcommand("delete", "Delete a folder and its contents.", workspaceOption, idOption("folder", "Folder", "folder")),
            ],
        },
        {
            name: "team",
            description: "Members and invites in your Tally organization.",
            type: ApplicationCommandOptionType.SubcommandGroup,
            options: [
                subcommand("members", "List members."),
                subcommand("remove", "Remove a member.", idOption("member", "Member", "member")),
                subcommand("invites", "List pending invites."),
                subcommand(
                    "invite",
                    "Invite people by email.",
                    { ...textOption("emails", "Email addresses, separated by commas"), max_length: 1000 },
                    workspaceOption,
                ),
                subcommand("cancel-invite", "Cancel a pending invite.", idOption("invite", "Invite", "invite")),
            ],
        },
    ],
    async execute(ctx) {
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const userId = ctx.user.id;
        const keyId = ctx.options.getString("key", true);
        const action = `${ctx.options.getSubcommandGroup()} ${ctx.options.getSubcommand()}`;
        const text = (name: string) => ctx.options.getString(name) ?? "";
        const workspaceId = text("workspace");
        const reply = (content: string) =>
            ctx.interaction.editReply({ content, allowedMentions: { parse: [] } });
        const changed = (content: string) => {
            clearTallyAccountChoices();
            return content;
        };
        const confirm = (content: string, run: (apiKey: string) => Promise<string>) =>
            ctx.interaction.editReply({
                content,
                components: [buildTallyConfirmation(userId, async () => {
                    const apiKey = await getTallyAccountKey(userId, keyId);
                    return apiKey ? changed(await run(apiKey)) : "That key is no longer available.";
                })],
            });

        try {
            const apiKey = await getTallyAccountKey(userId, keyId);
            if (!apiKey) return reply("Select one of your saved keys with Pro features on (`/tally-key pro`).");

            switch (action) {
                case "workspace list":
                    return reply(list(
                        (await listAllTallyWorkspaces(apiKey)).map((item) =>
                            `- **${item.name}** (\`${item.id}\`) • ${item.members?.length ?? 0} member(s)`),
                        "No workspaces.",
                    ));
                case "workspace show": {
                    const item = await getWorkspace(apiKey, workspaceId);
                    return reply(list([
                        `## ${item.name}`,
                        `Members: ${item.members?.map((member) => member.fullName).join(", ") || "none"}`,
                        `Pending invites: ${item.invites?.map((invite) => invite.email).join(", ") || "none"}`,
                        `Folders: ${item.folders?.map((folder) => folder.name).join(", ") || "none"}`,
                    ], ""));
                }
                case "workspace create": {
                    const item = await createWorkspace(apiKey, { name: text("name") });
                    return reply(changed(`Created workspace **${item.name}**.`));
                }
                case "workspace rename":
                    await updateWorkspace(apiKey, workspaceId, { name: text("name") });
                    return reply(changed("Workspace renamed."));
                case "workspace delete": {
                    const { name } = await getWorkspace(apiKey, workspaceId);
                    return confirm(`Delete workspace **${name}**? Its forms are deleted too.`, async (current) => {
                        await deleteWorkspace(current, workspaceId);
                        return "Workspace deleted.";
                    });
                }
                case "folder list":
                    return reply(list(formatTallyFolderTree(await listFolders(apiKey, workspaceId)), "No folders."));
                case "folder create": {
                    const parentId = text("parent");
                    const item = await createFolder(apiKey, workspaceId, {
                        name: text("name"),
                        ...(parentId ? { parentId } : {}),
                    });
                    return reply(changed(`Created folder **${item.name}**.`));
                }
                case "folder update": {
                    const parentId = ctx.options.getBoolean("move_to_root") ? null : text("parent") || undefined;
                    const update = {
                        ...(text("name") ? { name: text("name") } : {}),
                        ...(text("to_workspace") ? { workspaceId: text("to_workspace") } : {}),
                        ...(parentId !== undefined ? { parentId } : {}),
                    };
                    if (!Object.keys(update).length) return reply("Choose a new name or destination.");
                    await updateFolder(apiKey, workspaceId, text("folder"), update);
                    return reply(changed("Folder updated."));
                }
                case "folder delete": {
                    const folderId = text("folder");
                    const folder = (await listFolders(apiKey, workspaceId)).find((item) => item.id === folderId);
                    if (!folder) return reply("That folder was not found.");
                    return confirm(
                        `Delete folder **${folder.name}** and its subfolders? Its forms move to Tally's trash.`,
                        async (current) => {
                            await deleteFolder(current, workspaceId, folderId);
                            return "Folder deleted.";
                        },
                    );
                }
                case "team members":
                    return reply(list(
                        (await listOrganizationUsers(apiKey, await getTallyOrganizationId(apiKey)))
                            .map((item) => `- **${item.fullName}** • ${item.email}`),
                        "No members.",
                    ));
                case "team remove": {
                    const organization = await getTallyOrganizationId(apiKey);
                    const memberId = text("member");
                    const member = (await listOrganizationUsers(apiKey, organization)).find((item) => item.id === memberId);
                    if (!member) return reply("That member was not found.");
                    return confirm(`Remove **${member.fullName}** (${member.email}) from your Tally organization?`, async (current) => {
                        await removeOrganizationUser(current, organization, memberId);
                        return "Member removed.";
                    });
                }
                case "team invites":
                    return reply(list(
                        (await listInvites(apiKey, await getTallyOrganizationId(apiKey))).map((item) => `- ${item.email}`),
                        "No pending invites.",
                    ));
                case "team invite":
                    await createInvites(apiKey, await getTallyOrganizationId(apiKey), {
                        workspaceIds: [workspaceId],
                        emails: text("emails"),
                    });
                    return reply(changed("Invites sent."));
                case "team cancel-invite": {
                    const organization = await getTallyOrganizationId(apiKey);
                    const inviteId = text("invite");
                    const invite = (await listInvites(apiKey, organization)).find((item) => item.id === inviteId);
                    if (!invite) return reply("That invite was not found.");
                    return confirm(`Cancel the invite for **${invite.email}**?`, async (current) => {
                        await cancelInvite(current, organization, inviteId);
                        return "Invite cancelled.";
                    });
                }
                default:
                    return reply("Unknown action.");
            }
        } catch (error) {
            return reply(describeTallyError(error));
        }
    },
});
