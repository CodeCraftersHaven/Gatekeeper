import type { KickBuiltInCommand } from "./index.js";

export const pingCommand: KickBuiltInCommand = {
    name: "ping",
    async execute(ctx) {
        await ctx.reply(`Pong, @${ctx.senderUsername}! Gatekeeper is online.`);
    },
};
