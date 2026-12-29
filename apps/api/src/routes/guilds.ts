import type { FastifyInstance } from "fastify";
import { hashVerificationPassword } from "../lib/verification-password.js";
import {
  getBotGuildIds,
  getBotGuildChannels,
  getBotGuildRoles,
  createBotVoiceChannel,
  createBotCategory,
  setBotChannelParent,
  positionBotChannel,
  updateBotChannelName,
  updateBotChannelPermissions,
  getBotInviteUrl,
  getCurrentUserGuilds,
  hasAdministratorPermission,
  guildIconUrl,
  createBotEmbedMessage,
  createBotVerificationMessage,
  updateBotVerificationMessage,
  addBotReaction,
  deleteBotMessage,
} from "../lib/discord.js";

const channelFieldLabels: Record<string, string> = {
  welcomeC: "Welcome messages",
  leaveC: "Leave messages",
  introC: "Introductions",
  announcementsChannelId: "Announcements",
  liveAlertChannelId: "Live notifications",
  birthdayAnnounceChan: "Birthday announcements",
  birthdayLogChannelId: "Birthday logs",
  taskLogsChannelId: "Task logs",
  gamingChannelId: "Gaming",
  modC: "Moderation",
  countingChannel: "Counting channel",
  rolesChannelId: "Roles",
  levelChannel: "Level up notifications",
};

export default async function guildRoutes(fastify: FastifyInstance) {
  // All servers visible to the logged-in user, annotated with permissions and bot presence.
  fastify.get(
    "/",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      try {
        const [userGuilds, botGuildIds] = await Promise.all([
          getCurrentUserGuilds(request.user.accessToken),
          getBotGuildIds(),
        ]);

        const guilds = userGuilds
          .map((guild) => {
            const botInGuild = botGuildIds.has(guild.id);
            return {
              id: guild.id,
              name: guild.name,
              icon: guildIconUrl(guild),
              owner: guild.owner,
              administrator: hasAdministratorPermission(guild),
              botInGuild,
              inviteUrl: !botInGuild ? getBotInviteUrl(guild.id) : null,
            };
          })
          .sort((a, b) => a.name.localeCompare(b.name));

        return guilds;
      } catch (err) {
        fastify.log.error(err);
        return reply.code(502).send({ error: "Failed to load guilds from Discord" });
      }
    },
  );

  fastify.get<{ Params: { guildId: string } }>(
    "/:guildId/settings",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { guildId } = request.params;

      try {
        const [userGuilds, botGuildIds] = await Promise.all([
          getCurrentUserGuilds(request.user.accessToken),
          getBotGuildIds(),
        ]);
        const userGuild = userGuilds.find((guild) => guild.id === guildId);

        if (!userGuild || !hasAdministratorPermission(userGuild)) {
          return reply.code(403).send({ error: "Administrator permissions are required." });
        }
        if (!botGuildIds.has(guildId)) {
          return reply.code(409).send({ error: "The bot is not in this server." });
        }

        const [guild, birthday, counter, welcome, botWelcome, economy, levelSettings, stats, verificationPanel, channels, roles] = await Promise.all([
          fastify.prisma.guild.findUnique({ where: { gID: guildId } }),
          fastify.prisma.birthday.findUnique({ where: { gID: guildId }, include: { settings: true } }),
          fastify.prisma.counter.findUnique({ where: { gID: guildId } }),
          fastify.prisma.welcomeSettings.findUnique({ where: { gID: guildId } }),
          fastify.prisma.botWelcomeMessages.findUnique({ where: { gID: guildId } }),
          fastify.prisma.economySettings.findUnique({ where: { gID: guildId } }),
          fastify.prisma.levelSettings.findUnique({ where: { gID: guildId } }),
          fastify.prisma.serverStats.findUnique({ where: { gID: guildId } }),
          fastify.prisma.systemSetupPanel.findUnique({ where: { gID_system: { gID: guildId, system: "verification" } } }),
          getBotGuildChannels(guildId),
          getBotGuildRoles(guildId),
        ]);
        const { verificationPasswordHash, ...publicGuild } = guild ?? { gID: guildId, gName: userGuild.name };
        void verificationPasswordHash;

        return {
          guild: {
            ...publicGuild,
            birthdayAnnounceChan: birthday?.settings.announceChannelId ?? "",
            birthdayEnabled: birthday?.settings.enabled ?? false,
            birthdayLogChannelId: birthday?.settings.logChannelId ?? "",
            birthdayLogMessageId: birthday?.settings.logMessageId ?? "",
            birthdayMonthLogMessageId: birthday?.settings.monthLogMessageId ?? "",
            countingChannel: counter?.channel ?? "",
            countingEnabled: counter?.active ?? false,
            welcomeC: welcome?.channelId ?? "",
            welcomeAvatarPosition: welcome?.avatarPosition ?? "middle",
            welcomeBackgroundUrl: welcome?.backgroundUrl ?? "",
            welcomeMode: ["text", "embed", "image", "container"].includes(welcome?.mode ?? "") ? welcome?.mode : "image",
            welcomeEmbedTitle: welcome?.embedTitle ?? "",
            welcomeEmbedDescription: welcome?.embedDescription ?? "",
            welcomeEmbedColor: welcome?.embedColor ?? "#5865F2",
            welcomeEmbedAuthor: welcome?.embedAuthor ?? "",
            welcomeEmbedTimestamp: welcome?.embedTimestamp ?? false,
            welcomeEmbedFields: welcome?.embedFields ?? "[]",
            welcomeContainerExtraText: welcome?.containerExtraText ?? "",
            welcomeContainerImageUrl: welcome?.containerImageUrl ?? "",
            welcomeContainerGalleryUrls: welcome?.containerGalleryUrls ?? "",
            welcomeContainerSeparators: welcome?.containerSeparators ?? true,
            botWelcomeMessage: botWelcome?.messagesArray.join("; ") ?? "",
            botWelcomeMultiple: botWelcome ? !botWelcome.singleMessage : false,
            economyCurrencyName: economy?.currencyName ?? "Coins",
            economyBankName: economy?.bankName ?? "Bank",
            economyCurrencyImageUrl: economy?.currencyImageUrl ?? "",
            economyBankImageUrl: economy?.bankImageUrl ?? "",
            leaveC: guild?.leaveChannelId ?? "",
            leaveEnabled: guild?.leaveEnabled ?? false,
            liveAlertChannelId: guild?.liveAlertChannelId ?? "",
            levelEnabled: levelSettings?.enabled ?? false,
            levelChannel: levelSettings?.channel ?? "",
            levelFirstReward: levelSettings?.firstReward ?? 1200,
            levelSecondReward: levelSettings?.secondReward ?? 900,
            levelThirdReward: levelSettings?.thirdReward ?? 700,
            levelParticipantReward: levelSettings?.participantReward ?? 100,
            statsAllChannel: stats?.allCountChan ?? "",
            statsUsersChannel: stats?.userCountChan ?? "",
            statsBotsChannel: stats?.botCountChan ?? "",
            statsCategoryId: stats?.categoryId ?? "",
            statsUnverifiedChannel: stats?.unverifiedCountChan ?? "",
            statsUnverifiedCount: stats?.unverifiedCount ?? 0,
            statsAllName: stats?.allCountName ?? "Total Members",
            statsUsersName: stats?.userCountName ?? "Users",
            statsBotsName: stats?.botCountName ?? "Bots",
            statsUnverifiedName: stats?.unverifiedCountName ?? "Unverified Users",
            verificationChannelId: verificationPanel?.channelId ?? "",
            verificationPanelMessageId: verificationPanel?.messageId ?? "",
            verificationMode: guild?.verificationMode ?? "reaction",
            verificationButtonLabel: guild?.verificationButtonLabel ?? "Verify with password",
          },
          channels: channels
            .map((channel) => ({
              ...channel,
              categoryName: channel.parent_id
                ? channels.find((parent) => parent.id === channel.parent_id && parent.type === 4)?.name
                : undefined,
            })),
          roles: roles.filter((role) => !role.managed),
        };
      } catch (err) {
        fastify.log.error(err);
        return reply.code(502).send({ error: "Failed to load guild settings" });
      }
    },
  );

  fastify.post<{
    Params: { guildId: string };
    Body: { channelId?: string; verifiedRole?: string; nonVerifiedRoleId?: string; mode?: string; messageId?: string; password?: string; buttonLabel?: string };
  }>(
    "/:guildId/verification",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { guildId } = request.params;
      try {
        const userGuilds = await getCurrentUserGuilds(request.user.accessToken);
        const userGuild = userGuilds.find((guild) => guild.id === guildId);
        if (!userGuild || !hasAdministratorPermission(userGuild)) return reply.code(403).send({ error: "Administrator permissions are required." });
        if (!(await getBotGuildIds()).has(guildId)) return reply.code(409).send({ error: "The bot is not in this server." });
        const channelId = request.body.channelId?.trim();
        const verifiedRole = request.body.verifiedRole?.trim();
        const nonVerifiedRoleId = request.body.nonVerifiedRoleId?.trim();
        const mode = request.body.mode ?? "reaction";
        const existingMessageId = request.body.messageId?.trim();
        const password = request.body.password?.trim();
        const rawButtonLabel = request.body.buttonLabel;
        if (rawButtonLabel !== undefined && typeof rawButtonLabel !== "string") return reply.code(400).send({ error: "The verification button label must be text." });
        const buttonLabel = typeof rawButtonLabel === "string" ? rawButtonLabel.trim() : "Verify with password";
        if (!channelId || !verifiedRole || !nonVerifiedRoleId) return reply.code(400).send({ error: "A verification channel, verified role, and non-verified role are required." });
        if (mode !== "reaction" && mode !== "button" && mode !== "password") return reply.code(400).send({ error: "Choose a valid verification mode." });
        if (buttonLabel.length < 1 || buttonLabel.length > 80) return reply.code(400).send({ error: "The verification button label must be between 1 and 80 characters." });
        const currentGuild = await fastify.prisma.guild.findUnique({ where: { gID: guildId } });
        if (mode === "password" && ((!password && !currentGuild?.verificationPasswordHash) || (password && password.length > 100))) return reply.code(400).send({ error: "A verification password between 1 and 100 characters is required when first enabling password verification." });
        const passwordHash = mode === "password" && password ? await hashVerificationPassword(password) : undefined;
        const existingPanel = await fastify.prisma.systemSetupPanel.findUnique({ where: { gID_system: { gID: guildId, system: "verification" } } });
        const targetChannelId = existingPanel?.channelId ?? channelId;
        const targetMessageId = existingPanel?.messageId ?? existingMessageId;
        const message = targetMessageId
          ? await updateBotVerificationMessage(targetChannelId, targetMessageId, mode, buttonLabel)
          : await createBotVerificationMessage(targetChannelId, mode, buttonLabel);
        if (mode === "reaction") await addBotReaction(targetChannelId, message.id, "✅");
        await fastify.prisma.$transaction([
          fastify.prisma.guild.upsert({ where: { gID: guildId }, update: { verifiedRole, nonVerifiedRoleId, verificationMode: mode, verificationButtonLabel: buttonLabel, reactionMessageId: mode === "reaction" ? message.id : "", ...(passwordHash ? { verificationPasswordHash: passwordHash } : {}) }, create: { gID: guildId, gName: userGuild.name, verifiedRole, nonVerifiedRoleId, verificationMode: mode, verificationButtonLabel: buttonLabel, reactionMessageId: mode === "reaction" ? message.id : "", ...(passwordHash ? { verificationPasswordHash: passwordHash } : {}) } }),
                fastify.prisma.systemSetupPanel.upsert({ where: { gID_system: { gID: guildId, system: "verification" } }, update: { channelId: targetChannelId, messageId: message.id }, create: { id: `${guildId}-verification`, gID: guildId, system: "verification", channelId: targetChannelId, messageId: message.id } }),
        ]);
        return { messageId: message.id, updated: Boolean(existingPanel?.messageId) };
      } catch (err) {
        fastify.log.error(err);
        return reply.code(502).send({ error: "Failed to create verification panel" });
      }
    },
  );

  fastify.put<{
    Params: { guildId: string };
    Body: Record<string, unknown>;
  }>(
    "/:guildId/settings",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { guildId } = request.params;
      const editableFields = [
        "announcementsChannelId", "liveAlertChannelId", "rolesChannelId", "modC", "birthdayAnnounceChan",
        "birthdayEnabled",
        "countingChannel", "countingEnabled",
        "levelEnabled", "levelChannel", "levelFirstReward", "levelSecondReward", "levelThirdReward", "levelParticipantReward",
        "birthdayLogChannelId", "gamingChannelId", "taskLogsChannelId", "verifiedRole",
        "reactionMessageID", "welcomeC", "welcomeAvatarPosition", "welcomeBackgroundUrl", "welcomeMode", "welcomeEmbedTitle", "welcomeEmbedDescription", "welcomeEmbedColor", "welcomeEmbedAuthor", "welcomeEmbedTimestamp", "welcomeEmbedFields", "welcomeContainerExtraText", "welcomeContainerImageUrl", "welcomeContainerGalleryUrls", "welcomeContainerSeparators", "leaveC", "introC",
        "botWelcomeMessage", "botWelcomeMultiple",
        "economyCurrencyName", "economyBankName", "economyCurrencyImageUrl", "economyBankImageUrl",
        "statsAllChannel", "statsUsersChannel", "statsBotsChannel", "statsCategoryId", "statsAllName", "statsUsersName", "statsBotsName", "statsUnverifiedChannel", "statsUnverifiedName",
      ] as const;

      try {
        const userGuilds = await getCurrentUserGuilds(request.user.accessToken);
        const userGuild = userGuilds.find((guild) => guild.id === guildId);
        if (!userGuild || !hasAdministratorPermission(userGuild)) {
          return reply.code(403).send({ error: "Administrator permissions are required." });
        }
        if (!(await getBotGuildIds()).has(guildId)) {
          return reply.code(409).send({ error: "The bot is not in this server." });
        }

        const [previousGuild, previousCounter, previousBirthday, previousWelcome, previousLevelSettings] = await Promise.all([
          fastify.prisma.guild.findUnique({ where: { gID: guildId } }),
          fastify.prisma.counter.findUnique({ where: { gID: guildId } }),
          fastify.prisma.birthday.findUnique({ where: { gID: guildId }, include: { settings: true } }),
          fastify.prisma.welcomeSettings.findUnique({ where: { gID: guildId } }),
          fastify.prisma.levelSettings.findUnique({ where: { gID: guildId } }),
        ]);
        const previousChannelValues: Record<string, string> = {
          welcomeC: previousWelcome?.channelId ?? "",
          leaveC: previousGuild?.leaveChannelId ?? "",
          introC: previousGuild?.introC ?? "",
          announcementsChannelId: previousGuild?.announcementsChannelId ?? "",
          liveAlertChannelId: previousGuild?.liveAlertChannelId ?? "",
          birthdayAnnounceChan: previousBirthday?.settings.announceChannelId ?? "",
          birthdayLogChannelId: previousBirthday?.settings.logChannelId ?? "",
          taskLogsChannelId: previousGuild?.taskLogsChannelId ?? "",
          gamingChannelId: previousGuild?.gamingChannelId ?? "",
          modC: previousGuild?.modC ?? "",
          countingChannel: previousCounter?.channel ?? "",
          rolesChannelId: previousGuild?.rolesChannelId ?? "",
          levelChannel: previousLevelSettings?.channel ?? "",
        };

        const data = Object.fromEntries(
          editableFields
            .filter((field) => {
              if (field === "birthdayEnabled") return typeof request.body?.[field] === "boolean";
              if (field === "countingEnabled") return typeof request.body?.[field] === "boolean";
              if (field === "levelEnabled") return typeof request.body?.[field] === "boolean";
              if (field === "welcomeEmbedTimestamp" || field === "welcomeContainerSeparators") return typeof request.body?.[field] === "boolean";
              if (field === "botWelcomeMultiple") return typeof request.body?.[field] === "boolean";
              if (typeof request.body?.[field] !== "string") return false;
              if (field === "welcomeAvatarPosition") {
                return ["left", "middle", "right"].includes(request.body[field] as string);
              }
              if (field === "welcomeBackgroundUrl") {
                if (request.body[field] === "") return true;
                try {
                  const url = new URL(request.body[field] as string);
                  return url.protocol === "https:";
                } catch {
                  return false;
                }
              }
              return true;
            })
            .map((field) => [field, request.body[field] as string]),
        );
        const birthdayData: { announceChannelId?: string; logChannelId?: string; enabled?: boolean } = {};
        if (typeof data.birthdayAnnounceChan === "string") birthdayData.announceChannelId = data.birthdayAnnounceChan;
        if (typeof data.birthdayLogChannelId === "string") birthdayData.logChannelId = data.birthdayLogChannelId;
        if (typeof request.body?.birthdayEnabled === "boolean") birthdayData.enabled = request.body.birthdayEnabled;
        const countingData: { channel?: string; active?: boolean } = {};
        if (typeof data.countingChannel === "string") countingData.channel = data.countingChannel;
        if (typeof request.body?.countingEnabled === "boolean") countingData.active = request.body.countingEnabled;
        const levelData: { enabled?: boolean; channel?: string; firstReward?: number; secondReward?: number; thirdReward?: number; participantReward?: number } = {};
        if (typeof request.body?.levelEnabled === "boolean") levelData.enabled = request.body.levelEnabled;
        if (typeof data.levelChannel === "string") levelData.channel = data.levelChannel;
        if (typeof request.body?.levelFirstReward === "number") levelData.firstReward = Math.max(0, request.body.levelFirstReward);
        if (typeof request.body?.levelSecondReward === "number") levelData.secondReward = Math.max(0, request.body.levelSecondReward);
        if (typeof request.body?.levelThirdReward === "number") levelData.thirdReward = Math.max(0, request.body.levelThirdReward);
        if (typeof request.body?.levelParticipantReward === "number") levelData.participantReward = Math.max(0, request.body.levelParticipantReward);
        const statsData: { allCountChan?: string; userCountChan?: string; botCountChan?: string; unverifiedCountChan?: string; categoryId?: string; allCountName?: string; userCountName?: string; botCountName?: string; unverifiedCountName?: string } = {};
        if (typeof data.statsAllChannel === "string") statsData.allCountChan = data.statsAllChannel;
        if (typeof data.statsUsersChannel === "string") statsData.userCountChan = data.statsUsersChannel;
        if (typeof data.statsBotsChannel === "string") statsData.botCountChan = data.statsBotsChannel;
        if (typeof data.statsCategoryId === "string") statsData.categoryId = data.statsCategoryId;
        if (typeof data.statsUnverifiedChannel === "string") statsData.unverifiedCountChan = data.statsUnverifiedChannel;
        const requestedUnverifiedName = typeof data.statsUnverifiedName === "string" ? data.statsUnverifiedName.trim() : "";
        const existingStats = await fastify.prisma.serverStats.findUnique({ where: { gID: guildId } });
        const hasSavedStatsNameInput = [data.statsAllName, data.statsUsersName, data.statsBotsName, data.statsUnverifiedName].some(value => typeof value === "string");
        if (request.body?.statsCreateMissing === true || statsData.categoryId || statsData.unverifiedCountChan || (existingStats && hasSavedStatsNameInput)) {
          const names = {
            all: typeof data.statsAllName === "string" && data.statsAllName.trim() ? data.statsAllName.trim() : existingStats?.allCountName ?? "Total Members",
            users: typeof data.statsUsersName === "string" && data.statsUsersName.trim() ? data.statsUsersName.trim() : existingStats?.userCountName ?? "Users",
            bots: typeof data.statsBotsName === "string" && data.statsBotsName.trim() ? data.statsBotsName.trim() : existingStats?.botCountName ?? "Bots",
            unverified: requestedUnverifiedName || existingStats?.unverifiedCountName || "Unverified Users",
          };
          statsData.allCountName = names.all;
          statsData.userCountName = names.users;
          statsData.botCountName = names.bots;
          statsData.unverifiedCountName = names.unverified;
          const overwrites = [
            { id: guildId, allow: "1024", deny: "1048576" },
            ...(typeof previousGuild?.nonVerifiedRoleId === "string" && previousGuild.nonVerifiedRoleId ? [{ id: previousGuild.nonVerifiedRoleId, deny: "1025024" }] : []),
            ...(typeof previousGuild?.verifiedRole === "string" && previousGuild.verifiedRole ? [{ id: previousGuild.verifiedRole, allow: "1024", deny: "1048576" }] : []),
          ];
          const statsCategory = statsData.categoryId || existingStats?.categoryId
            ? statsData.categoryId || existingStats?.categoryId!
            : (await createBotCategory(guildId, "server stats", overwrites)).id;
          await positionBotChannel(guildId, statsCategory, 0);
          const channelId = async (current: string | undefined, name: string) => current || (await createBotVoiceChannel(guildId, name, overwrites)).id;
          statsData.allCountChan = await channelId(statsData.allCountChan || existingStats?.allCountChan, `${names.all}: ${existingStats?.allCount ?? 0}`);
          statsData.userCountChan = await channelId(statsData.userCountChan || existingStats?.userCountChan, `${names.users}: ${existingStats?.userCount ?? 0}`);
          statsData.botCountChan = await channelId(statsData.botCountChan || existingStats?.botCountChan, `${names.bots}: ${existingStats?.botCount ?? 0}`);
          const selectedUnverifiedChannel = typeof data.statsUnverifiedChannel === "string" ? data.statsUnverifiedChannel : existingStats?.unverifiedCountChan ?? "";
          statsData.unverifiedCountChan = selectedUnverifiedChannel || (request.body?.statsCreateMissing === true && requestedUnverifiedName
            ? (await createBotVoiceChannel(guildId, `${names.unverified}: ${(existingStats?.unverifiedCount ?? 0).toLocaleString()}`, overwrites)).id
            : "");
          await Promise.all([statsData.allCountChan, statsData.userCountChan, statsData.botCountChan, statsData.unverifiedCountChan].map((id) => id ? setBotChannelParent(id, statsCategory) : Promise.resolve()));
          await Promise.all([
            statsData.allCountChan ? updateBotChannelName(statsData.allCountChan, `${names.all}: ${(existingStats?.allCount ?? 0).toLocaleString()}`) : Promise.resolve(),
            statsData.userCountChan ? updateBotChannelName(statsData.userCountChan, `${names.users}: ${(existingStats?.userCount ?? 0).toLocaleString()}`) : Promise.resolve(),
            statsData.botCountChan ? updateBotChannelName(statsData.botCountChan, `${names.bots}: ${(existingStats?.botCount ?? 0).toLocaleString()}`) : Promise.resolve(),
            statsData.unverifiedCountChan ? updateBotChannelName(statsData.unverifiedCountChan, `${names.unverified}: ${(existingStats?.unverifiedCount ?? 0).toLocaleString()}`) : Promise.resolve(),
          ]);
          statsData.categoryId = statsCategory;
          await Promise.all([statsData.allCountChan, statsData.userCountChan, statsData.botCountChan, statsData.unverifiedCountChan].map((id) => id ? updateBotChannelPermissions(id, overwrites) : Promise.resolve()));
        }
        const welcomeData: Record<string, unknown> = Object.fromEntries(
          Object.entries(data)
            .filter(([field]) => field === "welcomeC" || field === "welcomeAvatarPosition" || field === "welcomeBackgroundUrl" || field === "welcomeMode" || field.startsWith("welcomeEmbed") || field.startsWith("welcomeContainer"))
            .map(([field, value]) => [
              { welcomeC: "channelId", welcomeAvatarPosition: "avatarPosition", welcomeBackgroundUrl: "backgroundUrl", welcomeMode: "mode", welcomeEmbedTitle: "embedTitle", welcomeEmbedDescription: "embedDescription", welcomeEmbedColor: "embedColor", welcomeEmbedAuthor: "embedAuthor", welcomeEmbedTimestamp: "embedTimestamp", welcomeEmbedFields: "embedFields", welcomeContainerExtraText: "containerExtraText", welcomeContainerImageUrl: "containerImageUrl", welcomeContainerGalleryUrls: "containerGalleryUrls", welcomeContainerSeparators: "containerSeparators" }[field],
              value,
            ]),
        );
        if (welcomeData.mode !== "text" && welcomeData.mode !== "embed" && welcomeData.mode !== "image" && welcomeData.mode !== "container") delete welcomeData.mode;
        if (typeof welcomeData.embedColor === "string" && !/^#[0-9A-Fa-f]{6}$/.test(welcomeData.embedColor)) delete welcomeData.embedColor;
        if (typeof welcomeData.embedFields === "string") {
          try { JSON.parse(welcomeData.embedFields); } catch { delete welcomeData.embedFields; }
        }
        const botWelcomeText = typeof data.botWelcomeMessage === "string" ? data.botWelcomeMessage.trim() : undefined;
        const botWelcomeData = botWelcomeText
          ? {
            gID: guildId,
            singleMessage: request.body?.botWelcomeMultiple !== true,
            messagesArray: request.body?.botWelcomeMultiple === true
              ? botWelcomeText.split(";").map((message) => message.trim()).filter(Boolean)
              : [botWelcomeText],
          }
          : null;
        const economyFields = ["economyCurrencyName", "economyBankName", "economyCurrencyImageUrl", "economyBankImageUrl"] as const;
        const economyData = Object.fromEntries(economyFields.map((field) => [
          { economyCurrencyName: "currencyName", economyBankName: "bankName", economyCurrencyImageUrl: "currencyImageUrl", economyBankImageUrl: "bankImageUrl" }[field],
          request.body[field] as string,
        ]).filter(([, value]) => typeof value === "string"));
        const guildData: Record<string, unknown> = Object.fromEntries(
          Object.entries(data).filter(([field]) => ![
            "birthdayAnnounceChan", "birthdayLogChannelId", "welcomeC", "welcomeAvatarPosition", "welcomeBackgroundUrl", "welcomeMode", "welcomeEmbedTitle", "welcomeEmbedDescription", "welcomeEmbedColor", "welcomeEmbedAuthor", "welcomeEmbedTimestamp", "welcomeEmbedFields", "welcomeContainerExtraText", "welcomeContainerImageUrl", "welcomeContainerGalleryUrls", "welcomeContainerSeparators", "leaveC",
            "birthdayEnabled", "countingChannel", "countingEnabled",
            "levelEnabled", "levelChannel", "levelFirstReward", "levelSecondReward", "levelThirdReward", "levelParticipantReward",
            "botWelcomeMessage", "botWelcomeMultiple",
            "economyCurrencyName", "economyBankName", "economyCurrencyImageUrl", "economyBankImageUrl",
            "statsAllChannel", "statsUsersChannel", "statsBotsChannel", "statsCategoryId", "statsUnverifiedChannel",
            "statsAllName", "statsUsersName", "statsBotsName", "statsUnverifiedName",
          ].includes(field)),
        );
        if (typeof data.leaveC === "string") {
          // Leave is enabled/disabled purely based on whether a channel is selected.
          guildData.leaveChannelId = data.leaveC;
          guildData.leaveEnabled = data.leaveC !== "";
        }
        const guild = await fastify.prisma.guild.upsert({
          where: { gID: guildId },
          create: { gID: guildId, gName: userGuild.name, ...guildData },
          update: guildData,
        });
        let birthdaySettings = null;
        if (Object.keys(birthdayData).length) {
          const birthday = await fastify.prisma.birthday.findUnique({
            where: { gID: guildId },
            select: { settingsId: true },
          });
          birthdaySettings = birthday
            ? await fastify.prisma.birthdaySettings.update({
              where: { gID: guildId },
              data: birthdayData,
            })
            : (await fastify.prisma.birthday.create({
              data: { gID: guildId, settings: { create: { gID: guildId, ...birthdayData } } },
              include: { settings: true },
            })).settings;
        }
        const welcomeSettings = Object.keys(welcomeData).length
          ? await fastify.prisma.welcomeSettings.upsert({
            where: { gID: guildId },
            create: { gID: guildId, ...welcomeData },
            update: welcomeData,
          })
          : null;
        const counter = Object.keys(countingData).length
          ? await fastify.prisma.counter.upsert({
            where: { gID: guildId },
            create: { gID: guildId, channel: countingData.channel ?? "", active: countingData.active ?? false, count: 0, highestCount: 0 },
            update: countingData,
          })
          : null;
        const botWelcome = botWelcomeData
          ? await fastify.prisma.botWelcomeMessages.upsert({
            where: { gID: guildId },
            create: botWelcomeData,
            update: { singleMessage: botWelcomeData.singleMessage, messagesArray: botWelcomeData.messagesArray },
          })
          : null;
        const economySettings = Object.keys(economyData).length
          ? await fastify.prisma.economySettings.upsert({
            where: { gID: guildId },
            create: { gID: guildId, ...economyData },
            update: economyData,
          })
          : null;
        const levelSettingsUpdated = Object.keys(levelData).length
          ? await fastify.prisma.levelSettings.upsert({
            where: { gID: guildId },
            create: { gID: guildId, ...levelData },
            update: levelData,
          })
          : null;
        const serverStats = Object.keys(statsData).length
          ? await fastify.prisma.serverStats.upsert({ where: { gID: guildId }, create: { gID: guildId, allCount: 0, userCount: 0, botCount: 0, ...statsData }, update: statsData })
          : null;
        if (serverStats) {
          const statsOverwrites = [
            { id: guildId, allow: "1024", deny: "1048576" },
            ...(previousGuild?.nonVerifiedRoleId ? [{ id: previousGuild.nonVerifiedRoleId, deny: "1025024" }] : []),
            ...(previousGuild?.verifiedRole ? [{ id: previousGuild.verifiedRole, allow: "1024", deny: "1048576" }] : []),
          ];
          await Promise.all([serverStats.allCountChan, serverStats.userCountChan, serverStats.botCountChan].filter(Boolean).map((channelId) => updateBotChannelPermissions(channelId, statsOverwrites)));
        }

        // Notify each newly-selected channel that it now backs that system.
        for (const [field, label] of Object.entries(channelFieldLabels)) {
          const newChannelId = data[field];
          if (typeof newChannelId !== "string" || !newChannelId || newChannelId === previousChannelValues[field]) continue;
          try {
            await createBotEmbedMessage(newChannelId, `${label} channel set`, `This channel has been set as the **${label}** channel for this server.`);
          } catch (err) {
            fastify.log.error(err, `Failed to post channel-set panel for ${field}`);
          }
        }

        return { guild: { ...guild, ...data, leaveC: guild.leaveChannelId, leaveEnabled: guild.leaveEnabled, ...(birthdaySettings ? { birthdayAnnounceChan: birthdaySettings.announceChannelId, birthdayLogChannelId: birthdaySettings.logChannelId } : {}), ...(counter ? { countingChannel: counter.channel, countingEnabled: counter.active } : {}), ...(serverStats ? { statsAllChannel: serverStats.allCountChan, statsUsersChannel: serverStats.userCountChan, statsBotsChannel: serverStats.botCountChan, statsCategoryId: serverStats.categoryId, statsUnverifiedChannel: serverStats.unverifiedCountChan, statsUnverifiedCount: serverStats.unverifiedCount, statsAllName: serverStats.allCountName, statsUsersName: serverStats.userCountName, statsBotsName: serverStats.botCountName, statsUnverifiedName: serverStats.unverifiedCountName } : {}), ...(botWelcome ? { botWelcomeMessage: botWelcome.messagesArray.join("; "), botWelcomeMultiple: !botWelcome.singleMessage } : {}), ...(economySettings ? { economyCurrencyName: economySettings.currencyName, economyBankName: economySettings.bankName, economyCurrencyImageUrl: economySettings.currencyImageUrl, economyBankImageUrl: economySettings.bankImageUrl } : {}), ...(welcomeSettings ? { welcomeC: welcomeSettings.channelId, welcomeAvatarPosition: welcomeSettings.avatarPosition, welcomeBackgroundUrl: welcomeSettings.backgroundUrl, welcomeMode: welcomeSettings.mode, welcomeEmbedTitle: welcomeSettings.embedTitle, welcomeEmbedDescription: welcomeSettings.embedDescription, welcomeEmbedColor: welcomeSettings.embedColor } : {}), ...(levelSettingsUpdated ? { levelEnabled: levelSettingsUpdated.enabled, levelChannel: levelSettingsUpdated.channel } : {}) } };
      } catch (err) {
        fastify.log.error(err);
        return reply.code(502).send({ error: "Failed to save guild settings" });
      }
    },
  );

  fastify.delete<{ Params: { guildId: string; system: string } }>(
    "/:guildId/systems/:system",
    { preHandler: fastify.authenticate },
    async (request, reply) => {
      const { guildId, system } = request.params;
      try {
        const userGuilds = await getCurrentUserGuilds(request.user.accessToken);
        const userGuild = userGuilds.find((guild) => guild.id === guildId);
        if (!userGuild || !hasAdministratorPermission(userGuild)) return reply.code(403).send({ error: "Administrator permissions are required." });
        if (!(await getBotGuildIds()).has(guildId)) return reply.code(409).send({ error: "The bot is not in this server." });

        if (system === "stickies") {
          const settings = await fastify.prisma.stickySettings.findUnique({ where: { guildId }, include: { stickies: true } });
          await Promise.all(settings?.stickies.map(sticky => deleteBotMessage(sticky.channelId, sticky.messageId).catch(() => undefined)) ?? []);
          await fastify.prisma.stickySettings.deleteMany({ where: { guildId } });
        }

        await fastify.prisma.$transaction(async (transaction) => {
          await transaction.systemSetupPanel.deleteMany({ where: { gID: guildId, system } });
          if (system === "temporaryVoice") {
            await transaction.temporaryVoiceSettings.updateMany({ where: { guildId }, data: { enabled: false } });
          }
          if (system === "welcome") await transaction.welcomeSettings.deleteMany({ where: { gID: guildId } });
          if (system === "birthdays") {
            await transaction.birthdaySubscription.deleteMany({ where: { gID: guildId } });
            const birthday = await transaction.birthday.findUnique({ where: { gID: guildId }, select: { settingsId: true } });
            if (birthday) {
              await transaction.birthday.delete({ where: { gID: guildId } });
              await transaction.birthdaySettings.delete({ where: { gID: birthday.settingsId } });
            }
          }
          if (system === "counting") {
            await transaction.countingUser.deleteMany({ where: { counterId: guildId } });
            await transaction.counter.deleteMany({ where: { gID: guildId } });
          }
          if (system === "serverStats") await transaction.serverStats.deleteMany({ where: { gID: guildId } });
          if (system === "leveling") await transaction.levelSettings.deleteMany({ where: { gID: guildId } });
          if (system === "reactionRoles") await transaction.reactionRole.deleteMany({ where: { gID: guildId } });
          if (system === "verification") await transaction.guild.updateMany({ where: { gID: guildId }, data: { verifiedRole: "", nonVerifiedRoleId: "", reactionMessageId: "", verificationMode: "reaction", verificationPasswordHash: "" } });
          if (system === "economy") {
            await transaction.economyListing.deleteMany({ where: { serverId: guildId } });
            await transaction.economyItemDefinition.deleteMany({ where: { serverId: guildId } });
            await transaction.economyFarmPlot.deleteMany({ where: { serverId: guildId } });
            await transaction.economyCraftJob.deleteMany({ where: { serverId: guildId } });
            await transaction.economyBoost.deleteMany({ where: { serverId: guildId } });
            await transaction.economyGameSession.deleteMany({ where: { serverId: guildId } });
            await transaction.economySettings.deleteMany({ where: { gID: guildId } });
          }
          if (system === "community") {
            await transaction.guild.update({ where: { gID: guildId }, data: { announcementsChannelId: "", liveAlertChannelId: "", rolesChannelId: "", modC: "", gamingChannelId: "", taskLogsChannelId: "", introC: "" } });
          }
        });
        return { deleted: true, system };
      } catch (err) {
        fastify.log.error(err);
        return reply.code(502).send({ error: "Failed to disable system" });
      }
    },
  );
}
