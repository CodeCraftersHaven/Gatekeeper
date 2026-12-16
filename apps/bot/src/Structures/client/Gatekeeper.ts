import { Client, GatewayIntentBits, Partials } from 'discord.js';

export class Gatekeeper extends Client {
  public readonly shardId: number;
  public readonly totalShards: number;

  constructor() {
    super({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildExpressions,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildWebhooks,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages
      ],
      partials: [
        Partials.Channel,
        Partials.GuildMember,
        Partials.GuildScheduledEvent,
        Partials.Message,
        Partials.Reaction,
        Partials.ThreadMember,
        Partials.User
      ],
      allowedMentions: {
        repliedUser: false,
        parse: ['everyone', 'roles', 'users']
      }
    });

    this.shardId = this.shard?.ids[0] ?? 0;
    this.totalShards = this.shard?.count ?? 1;

    process.on('unhandledRejection', err => {
      console.error(`[Shard #${this.shardId}] Unhandled Rejection:`, err);
    });
    process.on('uncaughtException', err => {
      console.error(`[Shard #${this.shardId}] Uncaught Exception:`, err);
    });
  }
}
