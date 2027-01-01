import type { FastifyInstance } from "fastify";
import authRoutes from "./auth.js";
import guildRoutes from "./guilds.js";
import statsRoutes from "./stats.js";
import reactionRoleRoutes from "./reaction-roles.js";
import economyRoutes from "./economy.js";
import stickyRoutes from "./sticky.js";
import containerRoutes from "./containers.js";
import premiumRoutes from "./premium.js";
import youtubeUploadRoutes from "./youtube-uploads.js";
import temporaryVoiceRoutes from "./temporary-voice.js";
import botProfileRoutes from "./bot-profile.js";
import tallyWebhookRoutes from "./tallyWebhook.js";
import inviteRoutes from "./invites.js";
import levelingRoutes from "./leveling.js";

export default async function router(fastify: FastifyInstance) {
    await fastify.register(authRoutes, { prefix: "/auth" });
    await fastify.register(guildRoutes, { prefix: "/guilds" });
    await fastify.register(statsRoutes, { prefix: "/stats" });
    await fastify.register(reactionRoleRoutes, { prefix: "/guilds" });
    await fastify.register(economyRoutes, { prefix: "/guilds" });
    await fastify.register(stickyRoutes, { prefix: "/guilds" });
    await fastify.register(containerRoutes, { prefix: "/guilds" });
    await fastify.register(premiumRoutes, { prefix: "/premium" });
    await fastify.register(youtubeUploadRoutes, { prefix: "/guilds" });
    await fastify.register(temporaryVoiceRoutes, { prefix: "/guilds" });
    await fastify.register(botProfileRoutes, { prefix: "/guilds" });
    await fastify.register(tallyWebhookRoutes, { prefix: "/tally" });
    await fastify.register(inviteRoutes, { prefix: "/inv" });
    await fastify.register(levelingRoutes, { prefix: "/guilds" });
}