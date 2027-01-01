import { getMe } from "../requests/users/getMe.js";
import { listWorkspaces } from "../requests/workspaces/listWorkspaces.js";
import type { TallyWorkspaceList } from "../types.js";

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
