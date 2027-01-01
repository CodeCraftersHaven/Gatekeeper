import { env } from "@gatekeeper/config";
import type {
  DiscordChannel,
  DiscordGuild,
  DiscordUser,
  GuildRole,
  TokenResponse,
} from "@gatekeeper/types";

const DISCORD_API = "https://discord.com/api/v10";
const ADMINISTRATOR = 0x8n;

async function discordFetch<T>(path: string, token: string, tokenType = "Bearer", init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${DISCORD_API}${path}`, {
    ...init,
    headers: { ...init.headers, Authorization: `${tokenType} ${token}` },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Discord API ${path} failed: ${res.status} ${body}`);
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export function getAuthorizeUrl(state: string) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
  url.searchParams.set("redirect_uri", env.DISCORD_REDIRECT_URI);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "identify guilds");
  url.searchParams.set("state", state);
  url.searchParams.set("prompt", "none");
  return url.toString();
}

async function exchangeToken(body: URLSearchParams): Promise<TokenResponse> {
  const res = await fetch(`${DISCORD_API}/oauth2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Discord token exchange failed: ${res.status} ${text}`);
  }

  return res.json() as Promise<TokenResponse>;
}

export function exchangeCodeForToken(code: string) {
  return exchangeToken(
    new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "authorization_code",
      code,
      redirect_uri: env.DISCORD_REDIRECT_URI,
    }),
  );
}

export function refreshAccessToken(refreshToken: string) {
  return exchangeToken(
    new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  );
}

export function getCurrentUser(accessToken: string) {
  return discordFetch<DiscordUser>("/users/@me", accessToken);
}

type CurrentUserGuildsCacheEntry = { expiresAt: number; request: Promise<DiscordGuild[]>; value: DiscordGuild[] | undefined };
const currentUserGuildsCache = new Map<string, CurrentUserGuildsCacheEntry>();
const CURRENT_USER_GUILDS_TTL_MS = 60_000;

export function getCurrentUserGuilds(accessToken: string) {
  const cached = currentUserGuildsCache.get(accessToken);
  if (cached && cached.expiresAt > Date.now()) return cached.request;

  const previousValue = cached?.value;
  const entry = { expiresAt: Date.now() + CURRENT_USER_GUILDS_TTL_MS, request: Promise.resolve([] as DiscordGuild[]), value: previousValue };
  entry.request = discordFetch<DiscordGuild[]>("/users/@me/guilds", accessToken)
    .then((guilds) => {
      entry.value = guilds;
      return guilds;
    })
    .catch((error) => {
      if (entry.value) return entry.value;
      if (currentUserGuildsCache.get(accessToken) === entry) currentUserGuildsCache.delete(accessToken);
      throw error;
    });
  currentUserGuildsCache.set(accessToken, entry);
  return entry.request;
}

export function getInviteJoinAuthorizeUrl(state: string) {
  const url = new URL(getAuthorizeUrl(state));
  url.searchParams.set("scope", "identify guilds.join");
  url.searchParams.set("prompt", "consent");
  return url.toString();
}

export function getBotGuildPreview(guildId: string) {
  return discordFetch<{ name: string; icon: string | null; approximate_member_count: number }>(`/guilds/${guildId}?with_counts=true`, env.DISCORD_TOKEN, "Bot");
}

export function getBotUser(userId: string) {
  return discordFetch<DiscordUser>(`/users/${userId}`, env.DISCORD_TOKEN, "Bot");
}

/** Returns false when the user was already a member. */
export async function addGuildMember(guildId: string, userId: string, accessToken: string) {
  const added = await discordFetch<unknown>(`/guilds/${guildId}/members/${userId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ access_token: accessToken }),
  });
  return added !== undefined;
}

export async function revokeToken(token: string) {
  const res = await fetch(`${DISCORD_API}/oauth2/token/revoke`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.DISCORD_CLIENT_ID, client_secret: env.DISCORD_CLIENT_SECRET, token }),
  });
  if (!res.ok) throw new Error(`Discord token revoke failed: ${res.status}`);
}

export function getBotGuildChannels(guildId: string) {
  return discordFetch<DiscordChannel[]>(`/guilds/${guildId}/channels`, env.DISCORD_TOKEN, "Bot");
}

export function createBotVoiceChannel(guildId: string, name: string, permissionOverwrites: Array<{ id: string; allow?: string; deny?: string }>, parentId?: string) {
  return discordFetch<DiscordChannel>(`/guilds/${guildId}/channels`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, type: 2, permission_overwrites: permissionOverwrites, ...(parentId ? { parent_id: parentId } : {}) }),
  });
}

export function createBotCategory(guildId: string, name: string, permissionOverwrites: Array<{ id: string; allow?: string; deny?: string }>) {
  return discordFetch<DiscordChannel>(`/guilds/${guildId}/channels`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, type: 4, permission_overwrites: permissionOverwrites }),
  });
}

export function setBotChannelParent(channelId: string, parentId: string) {
  return discordFetch<DiscordChannel>(`/channels/${channelId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parent_id: parentId }),
  });
}

export function updateBotChannelName(channelId: string, name: string) {
  return discordFetch<DiscordChannel>(`/channels/${channelId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
}

export function positionBotChannel(guildId: string, channelId: string, position: number) {
  return discordFetch<unknown>(`/guilds/${guildId}/channels`, env.DISCORD_TOKEN, "Bot", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ id: channelId, position }]),
  });
}

export function updateBotChannelPermissions(channelId: string, permissionOverwrites: Array<{ id: string; allow?: string; deny?: string }>) {
  return discordFetch<DiscordChannel>(`/channels/${channelId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ permission_overwrites: permissionOverwrites }),
  });
}

export async function grantBotChannelPermissions(channelId: string, overwriteId: string, type: 0 | 1, permissions: string) {
  const channel = await discordFetch<DiscordChannel & {
    permission_overwrites?: Array<{ id: string; type: number; allow: string; deny: string }>;
  }>(`/channels/${channelId}`, env.DISCORD_TOKEN, "Bot");
  const overwrite = channel.permission_overwrites?.find((entry) => entry.id === overwriteId && entry.type === type);
  const granted = BigInt(permissions);
  const allow = BigInt(overwrite?.allow ?? "0") | granted;
  const deny = BigInt(overwrite?.deny ?? "0") & ~granted;
  return discordFetch<unknown>(`/channels/${channelId}/permissions/${overwriteId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, allow: allow.toString(), deny: deny.toString() }),
  });
}

export function getBotGuildRoles(guildId: string) {
  return discordFetch<Array<GuildRole & { permissions: string }>>(`/guilds/${guildId}/roles`, env.DISCORD_TOKEN, "Bot");
}

export function getBotGuildMember(guildId: string) {
  return discordFetch<{ roles: string[] }>(`/guilds/${guildId}/members/${env.DISCORD_CLIENT_ID}`, env.DISCORD_TOKEN, "Bot");
}

export function createBotGuildRole(guildId: string, name: string) {
  return discordFetch<GuildRole>(`/guilds/${guildId}/roles`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, permissions: "0" }),
  });
}

export function deleteBotGuildRole(guildId: string, roleId: string) {
  return discordFetch<void>(`/guilds/${guildId}/roles/${roleId}`, env.DISCORD_TOKEN, "Bot", { method: "DELETE" });
}

async function imageUrlToDataUri(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download the image: HTTP ${res.status}`);
  const contentType = res.headers.get("content-type")?.split(";")[0] || "image/png";
  const buffer = Buffer.from(await res.arrayBuffer());
  return `data:${contentType};base64,${buffer.toString("base64")}`;
}

export type BotGuildProfileChanges = {
  nick?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  bio?: string | null;
};

/** Updates the bot's own per-server nickname/avatar/banner/bio. Image URLs are downloaded and sent as Discord requires. */
export async function updateBotGuildProfile(guildId: string, changes: BotGuildProfileChanges) {
  const body: Record<string, string | null> = {};
  if (changes.nick !== undefined) body.nick = changes.nick;
  if (changes.avatarUrl !== undefined) {
    body.avatar = changes.avatarUrl === null ? null : await imageUrlToDataUri(changes.avatarUrl);
  }
  if (changes.bannerUrl !== undefined) {
    body.banner = changes.bannerUrl === null ? null : await imageUrlToDataUri(changes.bannerUrl);
  }
  if (changes.bio !== undefined) body.bio = changes.bio;

  return discordFetch<{ nick: string | null; avatar: string | null; banner: string | null }>(
    `/guilds/${guildId}/members/@me`,
    env.DISCORD_TOKEN,
    "Bot",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

export async function createBotEmbedMessage(channelId: string, title: string, description: string) {
  return discordFetch<{ id: string }>(`/channels/${channelId}/messages`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ embeds: [{ title, description, color: 0x5865f2 }] }),
  });
}

type BotVerificationMode = "reaction" | "button" | "password";

function botVerificationComponents(mode: BotVerificationMode, buttonLabel = "Verify with password") {
  if (mode === "reaction") return [];
  return [{
    type: 1,
    components: [{
      type: 2,
      custom_id: mode === "password" ? "verification:password" : "verification:accept",
      label: mode === "password" ? buttonLabel : "Verify",
      style: 3,
    }],
  }];
}

export function createBotVerificationMessage(channelId: string, mode: BotVerificationMode, buttonLabel?: string) {
  const description = mode === "reaction"
    ? "React with any emoji to verify and unlock the server."
    : mode === "password"
      ? "Enter the verification password provided by the server staff."
      : "Click the button below to verify and unlock the server.";
  return discordFetch<{ id: string }>(`/channels/${channelId}/messages`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ embeds: [{ title: "Member verification", description, color: 0x57f287 }], components: botVerificationComponents(mode, buttonLabel) }),
  });
}

export function updateBotVerificationMessage(channelId: string, messageId: string, mode: BotVerificationMode, buttonLabel?: string) {
  return discordFetch<{ components?: Array<{ type: number; components?: Array<{ custom_id?: string }> }> }>(`/channels/${channelId}/messages/${messageId}`, env.DISCORD_TOKEN, "Bot")
    .then((message) => {
      const components = (message.components ?? [])
        .map((row) => ({ ...row, components: row.components?.filter((component) => !component.custom_id?.startsWith("verification:")) }))
        .filter((row) => row.type !== 1 || (row.components?.length ?? 0) > 0);
      const verificationComponents = botVerificationComponents(mode, buttonLabel);
      if (verificationComponents.length && components.length >= 5) throw new Error("This message already has the maximum number of component rows.");
      return discordFetch<{ id: string }>(`/channels/${channelId}/messages/${messageId}`, env.DISCORD_TOKEN, "Bot", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ components: [...components, ...verificationComponents] }),
      });
    });
}

type BotStickyMessage = {
  mode: "Text" | "Embed" | "Container";
  content: string;
  title: string;
  description: string;
  color: string;
};

function botStickyPayload(sticky: BotStickyMessage) {
  const color = /^#[0-9A-Fa-f]{6}$/.test(sticky.color) ? Number.parseInt(sticky.color.slice(1), 16) : 0x5865f2;
  if (sticky.mode === "Embed") {
    return { embeds: [{ ...(sticky.title ? { title: sticky.title } : {}), description: sticky.description || sticky.content, color }] };
  }
  if (sticky.mode === "Container") {
    return {
      flags: 1 << 15,
      components: [{
        type: 17, accent_color: color, components: [
          { type: 10, content: `**${sticky.title || "Sticky Message"}**` },
          { type: 14 },
          { type: 10, content: sticky.content },
        ]
      }],
    };
  }
  return { content: sticky.content };
}

export function createBotStickyMessage(channelId: string, sticky: BotStickyMessage) {
  return discordFetch<{ id: string }>(`/channels/${channelId}/messages`, env.DISCORD_TOKEN, "Bot", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(botStickyPayload(sticky)),
  });
}

export function updateBotStickyMessage(channelId: string, messageId: string, sticky: BotStickyMessage) {
  return discordFetch<{ id: string }>(`/channels/${channelId}/messages/${messageId}`, env.DISCORD_TOKEN, "Bot", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(botStickyPayload(sticky)),
  });
}

export async function addBotReaction(channelId: string, messageId: string, emoji: string) {
  const encodedEmoji = encodeURIComponent(emoji);
  await discordFetch<unknown>(`/channels/${channelId}/messages/${messageId}/reactions/${encodedEmoji}/@me`, env.DISCORD_TOKEN, "Bot", {
    method: "PUT",
  });
}

export async function deleteBotMessage(channelId: string, messageId: string) {
  await discordFetch<unknown>(`/channels/${channelId}/messages/${messageId}`, env.DISCORD_TOKEN, "Bot", { method: "DELETE" });
}

export async function checkBotHealth() {
  const startedAt = Date.now();
  try {
    await discordFetch<DiscordUser>("/users/@me", env.DISCORD_TOKEN, "Bot");
    return { status: "up" as const, latencyMs: Date.now() - startedAt };
  } catch {
    return { status: "down" as const, latencyMs: Date.now() - startedAt };
  }
}

export function hasAdministratorPermission(guild: DiscordGuild) {
  if (guild.owner) return true;
  try {
    return (BigInt(guild.permissions) & ADMINISTRATOR) === ADMINISTRATOR;
  } catch {
    return false;
  }
}

let botGuildsCache: { ids: Set<string>; expiresAt: number } | null = null;
const BOT_GUILDS_TTL_MS = 60_000;

export async function getBotGuildIds(): Promise<Set<string>> {
  if (botGuildsCache && botGuildsCache.expiresAt > Date.now()) {
    return botGuildsCache.ids;
  }

  const guilds = await discordFetch<DiscordGuild[]>("/users/@me/guilds", env.DISCORD_TOKEN, "Bot");
  const ids = new Set(guilds.map((g) => g.id));
  botGuildsCache = { ids, expiresAt: Date.now() + BOT_GUILDS_TTL_MS };
  return ids;
}

export function guildIconUrl(guild: Pick<DiscordGuild, "id" | "icon">) {
  if (!guild.icon) return null;
  const ext = guild.icon.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.${ext}`;
}

export function getBotInviteUrl(guildId: string) {
  const url = new URL("https://discord.com/oauth2/authorize");
  url.searchParams.set("client_id", env.DISCORD_CLIENT_ID);
  url.searchParams.set("scope", "bot applications.commands");
  url.searchParams.set("permissions", "8");
  url.searchParams.set("guild_id", guildId);
  url.searchParams.set("disable_guild_select", "true");
  return url.toString();
}
