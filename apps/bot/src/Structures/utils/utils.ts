import { Context, Service } from '@sern/handler';
import {
  ActionRowBuilder,
  BaseGuildVoiceChannel,
  Guild,
  InteractionResponse,
  Message,
  ModalBuilder,
  Snowflake,
  SnowflakeUtil,
  TextChannel,
  TextInputBuilder
} from 'discord.js';
import { logger } from './adapters/logger.js';
import { env } from '@gatekeeper/config';

export enum IntegrationContextType {
  GUILD = 0,
  BOT_DM = 1,
  PRIVATE_CHANNEL = 2
}

export const owners = env.OWNER_IDS.split(',');
/**
 *
 * @param time Amount of time in seconds to wait before going to next line in code.
 * @description Waits a certain time before going to next function.
 */
export async function delay(time: number) {
  await (await import('node:timers/promises')).setTimeout(time * 1000);
}

export function getRandomMessage(names: string[]): string {
  const birthdayMessages = [
    '🎉 Happy Birthday, {names}! May your day be filled with joy and laughter!',
    "🎂 Wishing a fantastic birthday to {names}! Here's to another year of awesome!",
    "🥳 It's party time for {names}! Happy Birthday and make it a great one!",
    "🎈 Happy Birthday to the amazing {names}! Let's make some noise for the birthday crew!",
    '🌟 Special day alert! Happy Birthday, {names}! Time to celebrate you!',
    '🍰 Cake, candles, and good times await! Happy Birthday, {names}!',
    '🎊 Another year, another adventure! Happy Birthday to the wonderful {names}!',
    '🥂 Cheers to {names} on their birthday! Wishing you all the best today and always!',
    "🎁 Surprise! It's a birthday bonanza for {names}! Hope it's the best one yet!",
    '🎶 Sing it loud! Happy Birthday, {names}! May your day be as fabulous as you are!'];
  const randomIndex = Math.floor(Math.random() * birthdayMessages.length);
  let message = birthdayMessages[randomIndex];

  if (names.length === 1) {
    message = message.replace('{names}', names[0]);
  } else if (names.length === 2) {
    message = message.replace('{names}', `${names[0]} and ${names[1]}`);
  } else {
    const lastPerson = names.pop();
    message = message.replace('{names}', `${names.join(', ')}, and ${lastPerson}`);
  }

  return message;
}

export async function bdayAnnouncement(ctx: Context, names: string[]) {
  if (!ctx.inGuild) return;
  const birthday = await Service('prisma').birthday.findFirst({
    where: {
      gID: ctx.guildId!
    },
    include: { settings: true }
  });
  if (!birthday?.settings.enabled) return;
  const channel = ctx.guild?.channels.cache.get(birthday.settings.announceChannelId)! as TextChannel;
  if (!channel?.isTextBased()) return;
  const message = `@everyone, We have ${names.length > 1 ? `birthdays` : `a birthday`} today!\n${getRandomMessage(
    names
  )}`;
  await channel.send(message).then(msg => {
    msg.react('🎉').catch(err => logger.error(`Failed to react with 🎉: ${err}`));
  });
}

export function today(): string {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${month}/${day}`;
}
/**
 *
 * @param {string} mention The stringified mention to destructure.
 * @example ```ts
 * this.getId(<#1148024469210808341>);
 * > output: 1148024469210808341
 * ```
 * @returns {Snowflake}
 */
export function getId(mention: string): Snowflake | void {
  let id = '';
  if (mention.includes('@') && !mention.includes('&')) {
    id += mention.replaceAll(/[<@>]/g, '');
  }
  if (mention.includes('#')) {
    id += mention.replaceAll(/[<#>]/g, '');
  }
  if (mention.includes('@&')) {
    id += mention.replaceAll(/[<@&>]/g, '');
  }
  return isValidSnowflake(id) ? id : logger.error(`**${id}** is not a valid snowflake.`);
}

/**
 *
 * @param messages The message(s) to delete.
 * @param timeout How long to wait before deleting bot's response.
 * @returns Promise
 */
export async function deleteOnTimeout(
  messages: Message | Message[] | InteractionResponse,
  timeout: number
): Promise<void> {
  setTimeout(async () => {
    Array.isArray(messages)
      ? messages.forEach(async m => {
        await m.delete();
      })
      : await messages.delete();
  }, timeout);
}

/**
 * Check if a string is a valid Discord Snowflake.
 *
 * @param id The ID to check.
 * @return Is the ID a valid Discord Snowflake?
 */
export function isValidSnowflake(id: Snowflake): boolean {
  // Discord Epoch (January 1, 2015) 1420070400000
  const deconstructed = SnowflakeUtil.deconstruct(id);
  return deconstructed.timestamp >= 1420070400000 ? true : false;
}

/**
 *
 * @param {string} custom_id Custom ID of the Modal
 * @param {string} title Title of the Modal
 * @param {TextInputBuilder[]} components Array of Text Inputs to attach to the Modal
 * @requires 1-5 components
 * @returns {ModalBuilder} ModalBuilder
 */
export function createModal(custom_id: string, title: string, components: TextInputBuilder[]): ModalBuilder {
  if (components.length < 1) {
    throw new Error('Please provide at least one TextInputBuilder!');
  }
  if (components.length > 5) {
    throw new Error('You have too many TextInputBuilders! Max is 5!');
  }

  const rows: ActionRowBuilder<TextInputBuilder>[] = components.map(field => {
    return new ActionRowBuilder<TextInputBuilder>({
      components: [field]
    });
  });
  return new ModalBuilder({
    custom_id,
    title,
    components: rows
  });
}

export async function getEmoji(name: string): Promise<string> {
  const client = Service('@sern/client');
  const application = client?.application;
  if (!application) return name;

  const emojis = await application.emojis.fetch();
  const emoji = emojis.find(candidate => candidate.name === name);
  if (!emoji) return name;

  return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
}
/**
 *
 * @param guild Instance of Guild
 * @description Updates user counts in Database and sets name of channels in specified guild to the correct number of users.
 */
export async function channelUpdater(guild: Guild): Promise<any> {
  const client = Service('@sern/client');
  const prisma = Service('prisma');
  const db = await prisma.serverStats.findFirst({ where: { gID: guild.id } });
  if (!db) return logger.error(`[Channel Updater]: Guild ${guild.name} has no database entry! Please re-add me to the specified guild to create the entry.`);

  if (!client) return logger.error('[Channel Updater]: No client provided!');
  if (!client.guilds.cache.has(guild.id)) return logger.error(`[Channel Updater]: Guild ${guild.name} not found in my cache!`);

  const channelIds = [db.allCountChan, db.botCountChan, db.userCountChan, ...(db.unverifiedCountChan ? [db.unverifiedCountChan] : [])];
  for (const chanId of channelIds) {
    if (chanId) {
      const result = await guild.channels.fetch(chanId);
      if (!result) {
        return logger.error(
          `[Channel Updater]: ${chanId} does not exist in guild [${guild.name} - ${guild.id}]. Please check channel id's in database and try again!`
        );
      }
    } else
      return logger.error(`[Channel Updater]: ${chanId} does not exist in database for guild [${guild.name} - ${guild.id}]. Please check channel id's in database and try again!`);
  }

  const guildSettings = await prisma.guild.findUnique({ where: { gID: guild.id }, select: { nonVerifiedRoleId: true } });
  const unverifiedRoleId = guildSettings?.nonVerifiedRoleId ?? '';
  const unverifiedMembers = guild.members.cache.filter(member => {
    if (member.user.bot || !unverifiedRoleId || !member.roles.cache.has(unverifiedRoleId)) return false;
    return member.roles.cache.filter(role => role.id !== guild.id).size === 1;
  }).size;
  const humanCount = guild.members.cache.filter(member => !member.user.bot).size;
  const counts = {
    allCount: Math.max(0, Number(guild.memberCount) - unverifiedMembers),
    userCount: Math.max(0, humanCount - unverifiedMembers),
    botCount: Number(guild.members.cache.filter(member => member.user.bot).size),
    unverifiedCount: unverifiedMembers,
  };

  const total = guild?.channels.cache.get(db.allCountChan!) as BaseGuildVoiceChannel;
  const users = guild?.channels.cache.get(db.userCountChan!) as BaseGuildVoiceChannel;
  const bots = guild?.channels.cache.get(db.botCountChan!) as BaseGuildVoiceChannel;
  const unverified = db.unverifiedCountChan ? guild.channels.cache.get(db.unverifiedCountChan) as BaseGuildVoiceChannel : undefined;

  try {
    if (db.unverifiedCount !== counts.unverifiedCount) {
      await prisma.serverStats.update({ where: { id: db.id }, data: { unverifiedCount: counts.unverifiedCount } });
    }
    const channels = [
      { key: 'allCount', channel: total, prefix: db.allCountName || 'Total Members' },
      { key: 'userCount', channel: users, prefix: db.userCountName || 'Users' },
      { key: 'botCount', channel: bots, prefix: db.botCountName || 'Bots' },
      ...(unverified ? [{ key: 'unverifiedCount' as const, channel: unverified, prefix: db.unverifiedCountName || 'Unverified Users' }] : []),
    ] as const;
    for (const entry of channels) {
      const count = counts[entry.key];
      const channelName = `${entry.prefix}: ${count.toLocaleString()}`;
      if (count === db[entry.key] && entry.channel.name === channelName) continue;
      await prisma.serverStats.update({ where: { id: db.id }, data: { [entry.key]: count } });
      await entry.channel.setName(channelName);
    }
  } catch (err) {
    return logger.error(`[Channel Updater]: Error updating channels for guild [${guild.name} - ${guild.id}]: ${err}`);
  }
}

/**
 *
 * @param string The text you wish to capitalise. This will only capitalise the first letter in the string.
 * @param boolean If true, each word in the string will be capitalized. Else only first word will be capitalized.
 * @example ```ts
 * this.capitalise("string");
 * > output: "String"
 * ```
 * @example ```ts
 * this.capitalise("i'm a string", true);
 * > output: "I'm A String"
 * ```
 * @returns Capitalized string
 */
export function capitalise(text: string, boolean: boolean = false) {
  if (boolean === true) {
    return text
      .split(' ')
      .map(str => str.slice(0, 1).toUpperCase() + str.slice(1))
      .join(' ');
  }
  return text.slice(0, 1).toUpperCase() + text.slice(1);
}

export const ApplicationCommandOptionType = {
  Subcommand: 1,
  SubcommandGroup: 2,
  String: 3,
  Integer: 4,
  Boolean: 5,
  User: 6,
  Channel: 7,
  Role: 8,
  Mentionable: 9,
  Number: 10,
  Attachment: 11,
} as const;

export type ApplicationCommandOptionType =
  (typeof ApplicationCommandOptionType)[keyof typeof ApplicationCommandOptionType];

export interface InternalCooldownConfig {
  cooldownType: CooldownTypes;
  duration: number | [number, 's' | 'm' | 'd' | 'h'];
  userId: string;
  actionId: string;
  guildId?: string;
  channelId?: string;
}

export enum CooldownTypes {
  perUser = 'perUser',
  perUserPerGuild = 'perUserPerGuild',
  perGuild = 'perGuild',
  global = 'global',
  perChannel = 'perChannel',
  perUserPerChannel = 'perUserPerChannel'
}

export const cooldownDurations = {
  s: 1,
  m: 60,
  h: 60 * 60,
  d: 60 * 60 * 24
};