import { listFolders } from "../requests/folders/listFolders.js";
import { listInvites } from "../requests/organizations/listInvites.js";
import { listOrganizationUsers } from "../requests/organizations/listOrganizationUsers.js";
import { getMe } from "../requests/users/getMe.js";
import { listWorkspaces } from "../requests/workspaces/listWorkspaces.js";
import type { TallyWorkspaceList } from "../types.js";
import { getTallyAccountKey } from "./keys.js";

export type TallyAccountItem = "workspace" | "folder" | "member" | "invite";
type Choice = { name: string; value: string };

const choiceCache = new Map<string, { expiresAt: number; choices: Choice[] }>();

export async function listAllTallyWorkspaces(apiKey: string) {
    const items: NonNullable<TallyWorkspaceList["items"]> = [];
    for (let page = 1; page <= 5; page += 1) {
        const result = await listWorkspaces(apiKey, { page });
        items.push(...result.items ?? []);
        if (!result.hasMore) break;
    }
    return items;
}

export async function getTallyOrganizationId(apiKey: string): Promise<string> {
    const id = (await getMe(apiKey)).organizationId;
    if (!id) throw new Error("This Tally account has no organization.");
    return id;
}

async function loadChoices(apiKey: string, kind: TallyAccountItem, workspaceId: string): Promise<Choice[]> {
    if (kind === "workspace") {
        return (await listAllTallyWorkspaces(apiKey))
            .map((item) => ({ name: item.name ?? "", value: item.id ?? "" }));
    }
    if (kind === "folder") {
        if (!workspaceId) return [];
        return (await listFolders(apiKey, workspaceId)).map((item) => ({ name: item.name ?? "", value: item.id ?? "" }));
    }
    const organization = await getTallyOrganizationId(apiKey);
    if (kind === "member") {
        return (await listOrganizationUsers(apiKey, organization))
            .map((item) => ({ name: `${item.fullName} (${item.email})`, value: item.id ?? "" }));
    }
    return (await listInvites(apiKey, organization)).map((item) => ({ name: item.email ?? "", value: item.id ?? "" }));
}

/** Autocomplete choices from the user's Tally account, cached briefly. */
export async function getTallyAccountChoices(input: {
    userId: string;
    keyId: string;
    kind: TallyAccountItem;
    workspaceId: string;
    search: string;
}): Promise<Choice[]> {
    const { userId, keyId, kind, workspaceId } = input;
    const cacheKey = [userId, keyId, kind, workspaceId].join(":");
    let cached = choiceCache.get(cacheKey);
    if (!cached || cached.expiresAt <= Date.now()) {
        try {
            const apiKey = await getTallyAccountKey(userId, keyId);
            if (!apiKey) return [];
            cached = { expiresAt: Date.now() + 30_000, choices: await loadChoices(apiKey, kind, workspaceId) };
            choiceCache.set(cacheKey, cached);
        } catch {
            return [];
        }
    }
    const search = input.search.toLowerCase();
    return cached.choices
        .filter((choice) => choice.value && choice.name.toLowerCase().includes(search))
        .slice(0, 25)
        .map((choice) => ({ name: (choice.name || "Untitled").slice(0, 100), value: choice.value }));
}

/** Call after changing anything in the account. */
export function clearTallyAccountChoices(): void {
    choiceCache.clear();
}

export function formatTallyFolderTree(
    folders: { id?: string; name?: string; parentId?: string | null }[],
    parentId: string | null = null,
    depth = 0,
): string[] {
    if (depth > 10) return [];
    return folders
        .filter((folder) => (folder.parentId ?? null) === parentId)
        .flatMap((folder) => [
            `${"  ".repeat(depth)}- ${folder.name}`,
            ...formatTallyFolderTree(folders, folder.id ?? "", depth + 1),
        ]);
}
