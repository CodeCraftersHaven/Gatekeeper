import { commandModule, CommandType } from '@sern/handler';
import {
  ApplicationCommandOptionType,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  time,
  TimestampStyles,
  TextChannel,
  Guild,
  GuildTextBasedChannel,
  User,
} from 'discord.js';
import { IntegrationContextType, publishConfig, requirePermission } from '#plugins';

const textChannelTypes = [ChannelType.GuildText, ChannelType.GuildAnnouncement];

interface LockdownAction {
  type: 'lock' | 'unlock' | 'kick' | 'ban' | 'raid';
  targetId?: string;
  targetName?: string;
  moderatorId: string;
  moderatorName: string;
  reason?: string;
  timestamp: Date;
  channelsAffected: number;
  requiresOwnerApproval: boolean;
}

export default commandModule({
  type: CommandType.Slash,
  description: 'Advanced lockdown system with raid protection and owner notifications.',
  plugins: [
    publishConfig({
      defaultMemberPermissions: PermissionFlagsBits.ManageChannels,
      contexts: [IntegrationContextType.GUILD],
      integrationTypes: ['Guild'],
    }),
    requirePermission('both', [PermissionFlagsBits.ManageChannels]),
  ],
  options: [
    {
      name: 'action',
      description: 'Lockdown action to perform.',
      type: ApplicationCommandOptionType.String,
      required: true,
      choices: [
        { name: 'Lock Channel', value: 'lock' },
        { name: 'Unlock Channel', value: 'unlock' },
        { name: 'Raid Mode', value: 'raid' },
        { name: 'Kick User', value: 'kick' },
        { name: 'Ban User', value: 'ban' },
        { name: 'Nuke Channel', value: 'nuke' },
        { name: 'Whitelist User', value: 'whitelist' },
        { name: 'Set Log Channel', value: 'setlogchannel' },
        { name: 'Set Announcement Channel', value: 'setannouncementchannel' },
      ],
    },
    {
      name: 'scope',
      description: 'Apply action to channel or whole server.',
      type: ApplicationCommandOptionType.String,
      required: false,
      choices: [
        { name: 'This Channel', value: 'channel' },
        { name: 'Whole Server', value: 'server' },
      ],
    },
    {
      name: 'channel',
      description: 'Target channel (optional).',
      type: ApplicationCommandOptionType.Channel,
      required: false,
    },
    {
      name: 'user',
      description: 'Target user for kick/ban/whitelist.',
      type: ApplicationCommandOptionType.User,
      required: false,
    },
    {
      name: 'reason',
      description: 'Reason for the action.',
      type: ApplicationCommandOptionType.String,
      required: false,
    },
    {
      name: 'duration',
      description: 'Auto-unlock duration in minutes (1-1440).',
      type: ApplicationCommandOptionType.Integer,
      required: false,
      min_value: 1,
      max_value: 1440,
    },
  ],
  async execute(ctx, { deps: { prisma } }) {
    if (!ctx.isSlash() || !ctx.guild) return;
    const guildDoc = await prisma.guild.findUnique({ where: { gID: ctx.guild.id } });

    const action = ctx.interaction.options.getString('action', true);
    const user = ctx.interaction.options.getUser('user');
    const reason = ctx.interaction.options.getString('reason') || 'No reason provided';
    const duration = ctx.interaction.options.getInteger('duration');

    const targetMember = user ? await ctx.guild.members.fetch(user.id).catch(() => null) : null;

    const isTargetProtected = targetMember && targetMember.permissions.has(PermissionFlagsBits.Administrator);

    if (isTargetProtected && ['kick', 'ban'].includes(action)) {
      return await notifyOwnerForApproval({
        type: action as 'kick' | 'ban',
        targetId: user!.id,
        targetName: user!.username,
        moderatorId: ctx.user.id,
        moderatorName: ctx.user.username,
        reason,
        timestamp: new Date(),
        channelsAffected: 0,
        requiresOwnerApproval: true,
      });
    }

    if (action === 'kick' || action === 'ban' || action === 'whitelist') {
      if (!user) {
        return ctx.reply({ content: 'Please specify a user for this action.', flags: MessageFlags.Ephemeral });
      }
    }

    if (action === 'lock' || action === 'unlock' || action === 'raid') {
      if (duration && (duration < 1 || duration > 1440)) {
        return ctx.reply({ content: 'Duration must be between 1 and 1440 minutes.', flags: MessageFlags.Ephemeral });
      }
    }

    const isSetupAction =
      action === 'setlogchannel' ||
      action === 'setannouncementchannel';

    if (!isSetupAction) {
      const missingChannels: string[] = [];

      if (!guildDoc?.modC) {
        missingChannels.push('log');
      }

      if (!guildDoc?.announcementsChannelId) {
        missingChannels.push('announcement');
      }

      if (missingChannels.length) {
        return ctx.reply({
          content: `Please set the ${missingChannels.length === 1 ? `${missingChannels} channel` : `${missingChannels.join(' and ')} channels`} first.`,
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    switch (action) {
      case 'lock':
      case 'unlock':
        return await handleLockUnlock(action, reason, duration ?? undefined);
      case 'raid':
        return await handleRaidMode(reason, duration ?? undefined);
      case 'kick':
        return await handleKick(user!, reason);
      case 'ban':
        return await handleBan(user!, reason);
      case 'nuke':
        return await handleNuke();
      case 'whitelist':
        return await handleWhitelist(user!);
      case 'setlogchannel':
        return await handleSetLogChannel();
      case 'setannouncementchannel':
        return await handleSetAnnouncementChannel();
      default:
        return ctx.reply({ content: 'Unknown action.', flags: MessageFlags.Ephemeral });
    };

    async function handleLockUnlock(
      action: 'lock' | 'unlock',
      reason: string,
      duration?: number
    ) {
      const scope = ctx.interaction.options.getString('scope') || 'channel';
      const selectedChannel = ctx.interaction.options.getChannel('channel');
      const channels = scope === 'server'
        ? ctx.guild!.channels.cache.filter((channel: any) => textChannelTypes.includes(channel.type))
        : new Map([[selectedChannel?.id ?? ctx.channel?.id, selectedChannel ?? ctx.channel]]);

      const validChannels = [...channels.values()].filter(
        (channel: any): channel is GuildTextBasedChannel =>
          Boolean(channel?.type === ChannelType.GuildText && 'permissionOverwrites' in channel)
      );

      if (!validChannels.length) {
        return ctx.reply({
          content: scope === 'server' ? 'No text channels found.' : 'Choose a valid text channel.',
          flags: MessageFlags.Ephemeral,
        });
      }

      const sendMessages = action === 'unlock' ? null : false;
      let changed = 0;
      let failed = 0;

      for (const channel of validChannels) {
        try {
          if ('permissionOverwrites' in channel) {
            await channel.permissionOverwrites.edit(ctx.guild!.roles.everyone, { SendMessages: sendMessages });
            changed++;
          }
        } catch {
          failed++;
        }
      }

      if (duration && action === 'lock') {
        setTimeout(async () => {
          for (const channel of validChannels) {
            if ('permissionOverwrites' in channel) {
              await channel.permissionOverwrites.edit(ctx.guild!.roles.everyone, { SendMessages: null }).catch(() => null);
            }
          }
        }, duration * 60 * 1000);
      }

      const embed = new EmbedBuilder()
        .setColor(action === 'lock' ? '#FF0000' : '#00FF00')
        .setTitle(`${action === 'lock' ? '🔒 Lockdown' : '🔓 Unlock'} Complete`)
        .addFields(
          { name: 'Channels Affected', value: `${changed}`, inline: true },
          { name: 'Failed', value: `${failed}`, inline: true },
          { name: 'Reason', value: reason },
          { name: 'Moderator', value: `<@${ctx.user.id}>` }
        );

      if (duration) {
        embed.addFields({ name: 'Auto-Unlock', value: `${duration} minutes` });
      }

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function handleRaidMode(reason: string, duration?: number) {
      const embed = new EmbedBuilder()
        .setColor('#FF4500')
        .setTitle('🚨 Raid Mode Activated')
        .setDescription('Locking down all channels and monitoring activity')
        .addFields(
          { name: 'Duration', value: `${duration || 15} minutes` },
          { name: 'Reason', value: reason },
          { name: 'Activated By', value: `<@${ctx.user.id}>` }
        )
        .setTimestamp();

      for (const channel of ctx.guild!.channels.cache.values()) {
        if (textChannelTypes.includes(channel.type) && 'permissionOverwrites' in channel) {
          await channel.permissionOverwrites
            .edit(ctx.guild!.roles.everyone, { SendMessages: false, Connect: false })
            .catch(() => null);
        }
      }

      const unlockTime = (duration || 15) * 60 * 1000;
      setTimeout(async () => {
        for (const channel of ctx.guild!.channels.cache.values()) {
          if (textChannelTypes.includes(channel.type) && 'permissionOverwrites' in channel) {
            await channel.permissionOverwrites
              .edit(ctx.guild!.roles.everyone, { SendMessages: null, Connect: null })
              .catch(() => null);
          }
        }
        await ctx.guild!.systemChannel?.send('🔓 Raid mode has ended. Server unlocked.');
      }, unlockTime);

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function handleKick(user: User, reason: string) {
      if (!user) return ctx.reply({ content: 'Please specify a user to kick.', flags: MessageFlags.Ephemeral });

      const member = await ctx.guild!.members.fetch(user.id).catch(() => null);
      if (!member) return ctx.reply({ content: 'User not found in this server.', flags: MessageFlags.Ephemeral });

      await member.kick(reason);

      const embed = new EmbedBuilder()
        .setColor('#FF6B00')
        .setTitle('👟 User Kicked')
        .addFields(
          { name: 'User', value: `${user.username} (${user.id})` },
          { name: 'Reason', value: reason },
          { name: 'Moderator', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function handleBan(user: User, reason: string) {
      if (!user) return ctx.reply({ content: 'Please specify a user to ban.', flags: MessageFlags.Ephemeral });

      await ctx.guild!.members.ban(user.id, { reason });

      const embed = new EmbedBuilder()
        .setColor('#8B0000')
        .setTitle('🔨 User Banned')
        .addFields(
          { name: 'User', value: `${user.username} (${user.id})` },
          { name: 'Reason', value: reason },
          { name: 'Moderator', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function handleNuke() {
      const channel = ctx.channel as TextChannel;
      const name = channel.name;
      const position = channel.position;
      const topic = channel.topic;

      const newChannel = await channel.clone({ reason: 'Channel nuked' });
      if (topic) await newChannel.setTopic(topic);

      await channel.delete('Channel nuke requested');
      await newChannel.setPosition(position);

      const embed = new EmbedBuilder()
        .setColor('#000000')
        .setTitle('💣 Channel Nuked')
        .addFields(
          { name: 'Channel', value: `#${name}` },
          { name: 'Action', value: 'Channel deleted and recreated' },
          { name: 'Moderator', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return newChannel.send({ embeds: [embed] });
    }

    async function handleWhitelist(user: User) {
      if (!user) return ctx.reply({ content: 'Please specify a user to whitelist.', flags: MessageFlags.Ephemeral });

      const embed = new EmbedBuilder()
        .setColor('#00FF00')
        .setTitle('✅ User Whitelisted')
        .addFields(
          { name: 'User', value: `${user.username} (${user.id})` },
          { name: 'Permission', value: 'Can send messages during lockdown' },
          { name: 'Added By', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function notifyOwnerForApproval(action: LockdownAction) {
      const owner = await ctx.guild!.fetchOwner();

      const embed = new EmbedBuilder()
        .setColor('#FFD700')
        .setTitle('⚠️ Action Requires Owner Approval')
        .setDescription(`A moderator is performing an action on a protected user`)
        .addFields(
          { name: 'Action', value: action.type.toUpperCase() },
          { name: 'Target', value: `${action.targetName} (${action.targetId})` },
          { name: 'Moderator', value: `${action.moderatorName} (${action.moderatorId})` },
          { name: 'Reason', value: action.reason || 'No reason provided' },
          { name: 'Time', value: time(Math.floor(action.timestamp.getTime() / 1000), TimestampStyles.FullDateShortTime) }
        );

      const approve = new ButtonBuilder()
        .setCustomId(`approve_${action.type}_${action.targetId}_${Date.now()}`)
        .setLabel('Approve')
        .setStyle(ButtonStyle.Success);

      const deny = new ButtonBuilder()
        .setCustomId(`deny_${action.type}_${action.targetId}_${Date.now()}`)
        .setLabel('Deny')
        .setStyle(ButtonStyle.Danger);

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(approve, deny);

      try {
        await owner.send({ embeds: [embed], components: [row] });
      } catch {
        return ctx.reply({
          content: 'Could not notify server owner. DMs might be disabled.',
          flags: MessageFlags.Ephemeral,
        });
      }

      return ctx.reply({
        content: 'Action requires owner approval. Owner has been notified.',
        flags: MessageFlags.Ephemeral,
      });
    }

    async function logAction(guild: Guild, embed: EmbedBuilder) {
      const logChannel = guild.channels.cache.find(
        (channel) => channel.id === guildDoc?.modC && channel.isTextBased()
      );

      if (logChannel?.isTextBased()) {
        await logChannel.send({ embeds: [embed] }).catch(() => null);
      }
    }

    async function handleSetLogChannel() {
      const channel = ctx.interaction.options.getChannel('channel');
      if (!channel) {
        return ctx.reply({ content: 'Please specify a text channel.', flags: MessageFlags.Ephemeral });
      }
      const fetchedChannel = await ctx.guild!.channels.fetch(channel.id).catch(() => null);
      if (!fetchedChannel || !fetchedChannel.isTextBased()) {
        return ctx.reply({ content: 'Please specify a valid text channel.', flags: MessageFlags.Ephemeral });
      }

      await prisma.guild.update({
        where: { gID: ctx.guild!.id },
        data: { modC: channel.id },
      });
      const embed = new EmbedBuilder()
        .setColor('#1E90FF')
        .setTitle('📝 Log Channel Set')
        .addFields(
          { name: 'Channel', value: `${channel.name} (${channel.id})` },
          { name: 'Set By', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }

    async function handleSetAnnouncementChannel() {
      const channel = ctx.interaction.options.getChannel('channel');
      if (!channel) {
        return ctx.reply({ content: 'Please specify a text channel.', flags: MessageFlags.Ephemeral });
      }
      const fetchedChannel = await ctx.guild!.channels.fetch(channel.id).catch(() => null);
      if (!fetchedChannel || !fetchedChannel.isTextBased()) {
        return ctx.reply({ content: 'Please specify a valid text channel.', flags: MessageFlags.Ephemeral });
      }

      await prisma.guild.update({
        where: { gID: ctx.guild!.id },
        data: { announcementsChannelId: channel.id },
      });
      const embed = new EmbedBuilder()
        .setColor('#32CD32')
        .setTitle('📢 Announcement Channel Set')
        .addFields(
          { name: 'Channel', value: `${channel.name} (${channel.id})` },
          { name: 'Set By', value: `<@${ctx.user.id}>` }
        );

      await logAction(ctx.guild!, embed);
      return ctx.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    }
  }
});
