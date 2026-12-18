import { pingCommand } from "./ping.js";

export interface KickCommandContext {
    broadcasterUserId: number;
    channelId: string;
    messageId: string;
    senderUserId: number;
    senderUsername: string;
    isModOrBroadcaster: boolean;
    args: string[];
    reply: (content: string) => Promise<void>;
}

export interface KickBuiltInCommand {
    name: string;
    modOnly?: boolean;
    execute: (ctx: KickCommandContext) => Promise<void>;
}

export const builtInCommands = new Map<string, KickBuiltInCommand>([
    [pingCommand.name, pingCommand],
]);
