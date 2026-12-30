import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, MessageFlags } from "discord.js";
import type { PrismaClient } from "@gatekeeper/database";
import {
    buildTallyConfirmation,
    describeTallyError,
    openTallyAccount,
    type TallyClient,
    type TallyWorkspaceList,
} from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

type Choice = { name: string; value: string };
type Kind = "workspace" | "folder" | "member" | "invite";

// Autocomplete fires per keystroke; Tally allows 100 requests a minute.
const choiceCache = new Map<string, { expiresAt: number; choices: Choice[] }>();

async function listWorkspaces(client: TallyClient) {
    const items: NonNullable<TallyWorkspaceList["items"]> = [];
    for (let page = 1; page <= 5; page += 1) {
        const result = await client.listWorkspaces({ page });
        items.push(...result.items ?? []);
        if (!result.hasMore) break;
    }
    return items;
}

async function organizationId(client: TallyClient): Promise<string> {
    const id = (await client.getMe()).organizationId;
    if (!id) throw new Error("This Tally account has no organization.");
    return id;
}

async function loadChoices(client: TallyClient, kind: Kind, workspaceId: string): Promise<Choice[]> {
    if (kind === "workspace") {
        return (await listWorkspaces(client)).map((item) => ({ name: item.name ?? "", value: item.id ?? "" }));
    }
    if (kind === "folder") {
        if (!workspaceId) return [];
        return (await client.listFolders(workspaceId)).map((item) => ({ name: item.name ?? "", value: item.id ?? "" }));
    }
    const organization = await organizationId(client);
    if (kind === "member") {
        return (await client.listOrganizationUsers(organization))
            .map((item) => ({ name: `${item.fullName} (${item.email})`, value: item.id ?? "" }));
    }
    return (await client.listInvites(organization)).map((item) => ({ name: item.email ?? "", value: item.id ?? "" }));
}

function idOption(name: string, description: string, kind: Kind, required = true) {
    return {
        name,
        description,
        type: ApplicationCommandOptionType.String as const,
        required,
        autocomplete: true as const,
        command: {
            onEvent: [],
            async execute(ctx: any, { deps: { prisma } }: any) {
                const keyId = ctx.options.getString("key") ?? "";
                const workspaceId = kind === "folder"
                    ? (name === "parent" && ctx.options.getString("to_workspace")) || ctx.options.getString("workspace") || ""
                    : "";
                const cacheKey = [ctx.user.id, keyId, kind, workspaceId].join(":");
                let cached = choiceCache.get(cacheKey);
                if (!cached || cached.expiresAt <= Date.now()) {
                    try {
                        const client = await openTallyAccount(prisma, ctx.user.id, keyId);
                        if (!client) return ctx.respond([]);
                        cached = { expiresAt: Date.now() + 30_000, choices: await loadChoices(client, kind, workspaceId) };
                        choiceCache.set(cacheKey, cached);
                    } catch {
                        return ctx.respond([]);
                    }
                }
                const search = String(ctx.options.getFocused()).toLowerCase();
                return ctx.respond(cached.choices
                    .filter((choice) => choice.value && choice.name.toLowerCase().includes(search))
                    .slice(0, 25)
                    .map((choice) => ({ name: (choice.name || "Untitled").slice(0, 100), value: choice.value })));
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
        async execute(ctx: any, { deps: { prisma } }: any) {
            const credentials = await (prisma as PrismaClient).tallyCredential.findMany({
                where: {
                    ownerId: ctx.user.id,
                    proEnabled: true,
                    nickname: { contains: ctx.options.getFocused(), mode: "insensitive" },
                },
                orderBy: { nickname: "asc" },
                take: 25,
                select: { id: true, nickname: true },
            });
            return ctx.respond(credentials.map((credential) => ({ name: credential.nickname, value: credential.id })));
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

function folderTree(
    folders: { id?: string; name?: string; parentId?: string | null }[],
    parentId: string | null = null,
    depth = 0,
): string[] {
    if (depth > 10) return [];
    return folders
        .filter((folder) => (folder.parentId ?? null) === parentId)
        .flatMap((folder) => [
            `${"  ".repeat(depth)}- ${folder.name}`,
            ...folderTree(folders, folder.id ?? "", depth + 1),
        ]);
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
    async execute(ctx, { deps: { prisma } }) {
        await ctx.interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const userId = ctx.user.id;
        const keyId = ctx.options.getString("key", true);
        const action = `${ctx.options.getSubcommandGroup()} ${ctx.options.getSubcommand()}`;
        const text = (name: string) => ctx.options.getString(name) ?? "";
        const workspaceId = text("workspace");
        const reply = (content: string) =>
            ctx.interaction.editReply({ content, allowedMentions: { parse: [] } });
        const changed = (content: string) => {
            choiceCache.clear();
            return content;
        };
        const confirm = (content: string, run: (client: TallyClient) => Promise<string>) =>
            ctx.interaction.editReply({
                content,
                components: [buildTallyConfirmation(userId, async () => {
                    // Reopened so a key removed or switched off since asking is not used.
                    const client = await openTallyAccount(prisma, userId, keyId);
                    return client ? changed(await run(client)) : "That key is no longer available.";
                })],
            });

        try {
            const client = await openTallyAccount(prisma, userId, keyId);
            if (!client) return reply("Select one of your saved keys with Pro features on (`/tally-key pro`).");

            switch (action) {
                case "workspace list":
                    return reply(list(
                        (await listWorkspaces(client)).map((item) =>
                            `- **${item.name}** (\`${item.id}\`) • ${item.members?.length ?? 0} member(s)`),
                        "No workspaces.",
                    ));
                case "workspace show": {
                    const item = await client.getWorkspace(workspaceId);
                    return reply(list([
                        `## ${item.name}`,
                        `Members: ${item.members?.map((member) => member.fullName).join(", ") || "none"}`,
                        `Pending invites: ${item.invites?.map((invite) => invite.email).join(", ") || "none"}`,
                        `Folders: ${item.folders?.map((folder) => folder.name).join(", ") || "none"}`,
                    ], ""));
                }
                case "workspace create": {
                    const item = await client.createWorkspace({ name: text("name") });
                    return reply(changed(`Created workspace **${item.name}**.`));
                }
                case "workspace rename":
                    await client.updateWorkspace(workspaceId, { name: text("name") });
                    return reply(changed("Workspace renamed."));
                case "workspace delete": {
                    const { name } = await client.getWorkspace(workspaceId);
                    return confirm(`Delete workspace **${name}**? Its forms are deleted too.`, async (current) => {
                        await current.deleteWorkspace(workspaceId);
                        return "Workspace deleted.";
                    });
                }
                case "folder list":
                    return reply(list(folderTree(await client.listFolders(workspaceId)), "No folders."));
                case "folder create": {
                    const parentId = text("parent");
                    const item = await client.createFolder(workspaceId, {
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
                    await client.updateFolder(workspaceId, text("folder"), update);
                    return reply(changed("Folder updated."));
                }
                case "folder delete": {
                    const folderId = text("folder");
                    const folder = (await client.listFolders(workspaceId)).find((item) => item.id === folderId);
                    if (!folder) return reply("That folder was not found.");
                    return confirm(
                        `Delete folder **${folder.name}** and its subfolders? Its forms move to Tally's trash.`,
                        async (current) => {
                            await current.deleteFolder(workspaceId, folderId);
                            return "Folder deleted.";
                        },
                    );
                }
                case "team members":
                    return reply(list(
                        (await client.listOrganizationUsers(await organizationId(client)))
                            .map((item) => `- **${item.fullName}** • ${item.email}`),
                        "No members.",
                    ));
                case "team remove": {
                    const organization = await organizationId(client);
                    const memberId = text("member");
                    const member = (await client.listOrganizationUsers(organization)).find((item) => item.id === memberId);
                    if (!member) return reply("That member was not found.");
                    return confirm(`Remove **${member.fullName}** (${member.email}) from your Tally organization?`, async (current) => {
                        await current.removeOrganizationUser(organization, memberId);
                        return "Member removed.";
                    });
                }
                case "team invites":
                    return reply(list(
                        (await client.listInvites(await organizationId(client))).map((item) => `- ${item.email}`),
                        "No pending invites.",
                    ));
                case "team invite":
                    await client.createInvites(await organizationId(client), {
                        workspaceIds: [workspaceId],
                        emails: text("emails"),
                    });
                    return reply(changed("Invites sent."));
                case "team cancel-invite": {
                    const organization = await organizationId(client);
                    const inviteId = text("invite");
                    const invite = (await client.listInvites(organization)).find((item) => item.id === inviteId);
                    if (!invite) return reply("That invite was not found.");
                    return confirm(`Cancel the invite for **${invite.email}**?`, async (current) => {
                        await current.cancelInvite(organization, inviteId);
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
