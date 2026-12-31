import {
  ActivityType,
  Client,
  GatewayIntentBits,
  Partials,
  PresenceUpdateStatus,
} from 'discord.js';

export class Gatekeeper extends Client {
  public readonly shardId: number;
  public readonly totalShards: number;
  public clusterReady = false;
  public updatePresence?: () => Promise<void>;

  constructor() {
    super({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildExpressions,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildWebhooks,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.DirectMessages,
      ],
      partials: [
        Partials.Channel,
        Partials.GuildMember,
        Partials.GuildScheduledEvent,
        Partials.Message,
        Partials.Reaction,
        Partials.ThreadMember,
        Partials.User,
      ],
      allowedMentions: {
        repliedUser: false,
        parse: ['everyone', 'roles', 'users'],
      },
      presence: {
        status: PresenceUpdateStatus.Idle,
        activities: [
          {
            name: 'Custom Status',
            type: ActivityType.Custom,
            state: '🟡 Starting up shards...',
          },
        ],
      },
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
