import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createCanvas } from "canvas";
import { setImageLoader } from "@gatekeeper/canvas";
import { processLevelRankChange } from "../src/Structures/utils/leveling.ts";

setImageLoader(async () => createCanvas(8, 8).toBuffer("image/png"));
after(() => setImageLoader(null));

test("an empty dashboard channel falls back to the channel where XP was earned", async () => {
    const sent = [];
    const role = { id: "role", name: "Bronze", editable: true };
    const member = {
        displayName: "Member",
        user: { username: "member" },
        displayAvatarURL: () => "https://example.test/avatar.png",
        roles: { cache: new Map(), add: async () => {} },
    };
    const guild = {
        id: "guild",
        roles: { cache: new Map([[role.id, role]]) },
        channels: { cache: new Map([["fallback", { isTextBased: () => true, send: async payload => sent.push(payload) }]]) },
    };
    const prisma = { levelRank: { findMany: async () => [{ rank: 1, roleId: role.id }] } };

    await processLevelRankChange(prisma, guild, { levelsPerRank: 10, channel: "" }, "member", 999, 1000, member, "fallback");
    assert.equal(sent.length, 1);
    assert.match(sent[0].content, /Rank 1.*Bronze/);
});
