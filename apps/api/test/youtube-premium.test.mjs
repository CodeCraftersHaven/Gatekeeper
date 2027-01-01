import { strict as assert } from "node:assert";
import { after, test } from "node:test";
import Fastify from "fastify";
import youtubeUploadRoutes from "../src/routes/youtube-uploads.ts";

const originalFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
    const url = String(input);
    if (url !== "https://discord.com/api/v10/users/@me/guilds") {
        throw new Error(`Unexpected request: ${url}`);
    }
    return Response.json([{ id: "test-guild", permissions: "8" }]);
};
after(() => { globalThis.fetch = originalFetch; });

test("YouTube setup reports premium access alongside the existing subscription", async () => {
    let entitled = false;
    let entitlementError = false;
    const subscription = { guildId: "test-guild", youtubeChannelId: "test-channel" };
    const app = Fastify();
    app.decorate("authenticate", async (request) => {
        request.user = { id: "test-premium-user", accessToken: "test-access-token" };
    });
    app.decorate("prisma", {
        youtubeUploadSubscription: { findUnique: async () => subscription },
        premiumEntitlement: { findFirst: async () => {
            if (entitlementError) throw new Error("Database unavailable");
            return entitled ? { id: "entitlement" } : null;
        } },
    });
    await app.register(youtubeUploadRoutes);
    try {
        const withoutPremium = await app.inject({ method: "GET", url: "/test-guild/youtube-uploads" });
        assert.equal(withoutPremium.statusCode, 200);
        assert.deepEqual(withoutPremium.json(), { subscription, premium: false });

        entitled = true;
        const withPremium = await app.inject({ method: "GET", url: "/test-guild/youtube-uploads" });
        assert.equal(withPremium.statusCode, 200);
        assert.deepEqual(withPremium.json(), { subscription, premium: true });

        const unauthorized = await app.inject({ method: "GET", url: "/other-guild/youtube-uploads" });
        assert.equal(unauthorized.statusCode, 403);

        entitlementError = true;
        const failed = await app.inject({ method: "GET", url: "/test-guild/youtube-uploads" });
        assert.equal(failed.statusCode, 502);
        assert.deepEqual(failed.json(), { error: "Failed to load YouTube upload setup." });
    } finally {
        await app.close();
    }
});
