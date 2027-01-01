import { cancelInvite } from "../../requests/organizations/cancelInvite.js";
import { createInvites } from "../../requests/organizations/createInvites.js";
import { listInvites } from "../../requests/organizations/listInvites.js";
import { listOrganizationUsers } from "../../requests/organizations/listOrganizationUsers.js";
import { removeOrganizationUser } from "../../requests/organizations/removeOrganizationUser.js";
import { getTallyOrganizationId } from "../../services/account.js";
import { ask, confirmOrStop, done, pick, report, type TallyCategory } from "../steps.js";
import { pickWorkspace } from "./workspaces.js";

export const teamCategory: TallyCategory = {
    id: "team",
    name: "Team",
    description: "Members and invites in your organization.",
    pro: true,
    actions: [
        {
            id: "members",
            label: "List members",
            description: "Everyone in the organization",
            async *run(ctx) {
                const members = await listOrganizationUsers(ctx.apiKey, await getTallyOrganizationId(ctx.apiKey));
                return report("## Members", members.map((item) => `- **${item.fullName}** • ${item.email}`), "No members.");
            },
        },
        {
            id: "remove",
            label: "Remove a member",
            description: "Revoke their access",
            async *run(ctx) {
                const organization = await getTallyOrganizationId(ctx.apiKey);
                const members = await listOrganizationUsers(ctx.apiKey, organization);
                const id = yield* pick(
                    "Choose a member",
                    members.map((item) => ({ label: item.fullName || item.email, value: item.id, description: item.email })),
                    "No members.",
                );
                const member = members.find((item) => item.id === id);
                yield* confirmOrStop(`Remove **${member?.fullName}** (${member?.email}) from your Tally organization?`);
                await removeOrganizationUser(ctx.apiKey, organization, id);
                return done("Member removed.");
            },
        },
        {
            id: "invites",
            label: "List invites",
            description: "Pending invites",
            async *run(ctx) {
                const invites = await listInvites(ctx.apiKey, await getTallyOrganizationId(ctx.apiKey));
                return report("## Pending invites", invites.map((item) => `- ${item.email}`), "No pending invites.");
            },
        },
        {
            id: "invite",
            label: "Invite people",
            description: "By email, into a workspace",
            async *run(ctx) {
                const workspace = yield* pickWorkspace(ctx);
                const emails = yield* ask("Invite people", "Email addresses, comma separated");
                await createInvites(ctx.apiKey, await getTallyOrganizationId(ctx.apiKey), {
                    workspaceIds: [workspace.id],
                    emails,
                });
                return done("Invites sent.");
            },
        },
        {
            id: "cancel",
            label: "Cancel an invite",
            description: "Withdraw a pending invite",
            async *run(ctx) {
                const organization = await getTallyOrganizationId(ctx.apiKey);
                const invites = await listInvites(ctx.apiKey, organization);
                const id = yield* pick(
                    "Choose an invite",
                    invites.map((item) => ({ label: item.email, value: item.id })),
                    "No pending invites.",
                );
                yield* confirmOrStop(`Cancel the invite for **${invites.find((item) => item.id === id)?.email}**?`);
                await cancelInvite(ctx.apiKey, organization, id);
                return done("Invite cancelled.");
            },
        },
    ],
};
