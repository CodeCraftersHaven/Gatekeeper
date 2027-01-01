import type {
  Guild,
  GuildSettings,
  GuildSettingsResponse,
  ReactionRoleResponse,
  ReactionRolePanel,
  HealthResponse,
  Me,
  GatekeeperStats,
  EconomyItemDefinition,
  StickyMessage,
  StickySettingsResponse,
  Container,
  ContainerContent,
} from "@gatekeeper/types";

export type {
  Guild,
  GuildChannel,
  GuildSettings,
  GuildSettingsResponse,
  HealthResponse,
  Me,
  GatekeeperStats,
  Container,
  ContainerContent,
} from "@gatekeeper/types";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const TOKEN_KEY = "gatekeeper_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

const pendingGets = new Map<string, Promise<unknown>>();

export function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const method = (init.method ?? "GET").toUpperCase();
  const requestKey = `${method}:${path}:${token ?? ""}`;
  if (method === "GET") {
    const pending = pendingGets.get(requestKey);
    if (pending) return pending as Promise<T>;
  }

  const request = fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  }).then(async (res) => {
    if (!res.ok) {
      if (res.status === 401) clearToken();
      const body = await res.json().catch(() => ({}));
      throw new ApiError(body.error ?? `Request failed with ${res.status}`, res.status);
    }

    return res.json() as Promise<T>;
  });

  if (method === "GET") {
    pendingGets.set(requestKey, request);
    request.then(
      () => pendingGets.delete(requestKey),
      () => pendingGets.delete(requestKey),
    );
  }

  return request;
}

export const getMe = () => apiFetch<Me>("/auth/me");
export const getGuilds = () => apiFetch<Guild[]>("/guilds");

export const getGuildSettings = (guildId: string) => apiFetch<GuildSettingsResponse>(`/guilds/${guildId}/settings`);
export const saveGuildSettings = (guildId: string, settings: Partial<GuildSettings>) =>
  apiFetch<{ guild: GuildSettings }>(`/guilds/${guildId}/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
export const disableGuildSystem = (guildId: string, system: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/systems/${system}`, { method: "DELETE" });

export type LevelingRanks = {
  levelsPerRank: number;
  ranks: Array<{ rank: number; roleId: string }>;
  canManage: boolean;
  roles: Array<{ id: string; name: string; manageable: boolean }>;
};
export const getLevelingRanks = (guildId: string) => apiFetch<LevelingRanks>(`/guilds/${guildId}/leveling-ranks`);
export const saveLevelingInterval = (guildId: string, levelsPerRank: number) =>
  apiFetch<{ levelsPerRank: number }>(`/guilds/${guildId}/leveling-ranks/interval`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ levelsPerRank }),
  });
export const saveLevelingRank = (guildId: string, rank: number, role: { roleId: string } | { name: string }) =>
  apiFetch<{ rank: number; roleId: string }>(`/guilds/${guildId}/leveling-ranks/${rank}`, {
    method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(role),
  });
export const removeLevelingRank = (guildId: string, rank: number) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/leveling-ranks/${rank}`, { method: "DELETE" });

export const getReactionRoles = (guildId: string) => apiFetch<ReactionRoleResponse>(`/guilds/${guildId}/reaction-roles`);
export const createReactionRolePanel = (guildId: string, panel: { channelId: string; title: string; description: string; entries: Array<{ roleId: string; emoji: string }> }) =>
  apiFetch<{ panel: ReactionRolePanel }>(`/guilds/${guildId}/reaction-roles`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(panel),
  });
export const deleteReactionRolePanel = (guildId: string, panelId: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/reaction-roles/${panelId}`, { method: "DELETE" });
export const createVerificationPanel = (guildId: string, settings: { channelId: string; verifiedRole: string; nonVerifiedRoleId: string; mode: "reaction" | "button" | "password"; messageId?: string; password?: string; buttonLabel?: string }) =>
  apiFetch<{ messageId: string; updated: boolean }>(`/guilds/${guildId}/verification`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
export const getEconomyItems = (guildId: string) => apiFetch<EconomyItemDefinition[]>(`/guilds/${guildId}/economy/items`);
export const createEconomyItem = (guildId: string, item: { item: string; game: EconomyItemDefinition["game"]; value: number }) =>
  apiFetch<EconomyItemDefinition>(`/guilds/${guildId}/economy/items`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) });
export const updateEconomyItem = (guildId: string, itemId: string, item: { game?: EconomyItemDefinition["game"]; value?: number }) =>
  apiFetch<EconomyItemDefinition>(`/guilds/${guildId}/economy/items/${itemId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item) });
export const deleteEconomyItem = (guildId: string, itemId: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/economy/items/${itemId}`, { method: "DELETE" });
export const getStickySettings = (guildId: string) => apiFetch<StickySettingsResponse>(`/guilds/${guildId}/stickies`);
export const saveStickySettings = (guildId: string, settings: Pick<StickySettingsResponse, "enabled" | "logsChannelId">) =>
  apiFetch<Pick<StickySettingsResponse, "enabled" | "logsChannelId">>(`/guilds/${guildId}/stickies/settings`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(settings) });
export const createStickyMessage = (guildId: string, sticky: Omit<StickyMessage, "id" | "messageId">) =>
  apiFetch<StickyMessage>(`/guilds/${guildId}/stickies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sticky) });
export const updateStickyMessage = (guildId: string, stickyId: string, sticky: Omit<StickyMessage, "id" | "messageId">) =>
  apiFetch<StickyMessage>(`/guilds/${guildId}/stickies/${stickyId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sticky) });
export const deleteStickyMessage = (guildId: string, stickyId: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/stickies/${stickyId}`, { method: "DELETE" });

export type YoutubeUploadSetup = {
  id: string;
  userId: string;
  guildId: string;
  channelId: string;
  youtubeChannelId: string;
  messageTemplate: string;
  lastVideoId: string | null;
};
export const getYoutubeUploadSetup = (guildId: string) =>
  apiFetch<{ subscription: YoutubeUploadSetup | null; premium: boolean }>(`/guilds/${guildId}/youtube-uploads`);
export const saveYoutubeUploadSetup = (guildId: string, setup: Pick<YoutubeUploadSetup, "channelId" | "youtubeChannelId" | "messageTemplate">) =>
  apiFetch<{ subscription: YoutubeUploadSetup }>(`/guilds/${guildId}/youtube-uploads`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(setup),
  });
export const deleteYoutubeUploadSetup = (guildId: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/youtube-uploads`, { method: "DELETE" });

export type TemporaryVoiceSetup = {
  guildId: string;
  triggerChannelId: string;
  categoryId: string | null;
  defaultUserLimit: number;
  enabled: boolean;
};
export const getTemporaryVoiceSetup = (guildId: string) =>
  apiFetch<{ settings: TemporaryVoiceSetup | null }>(`/guilds/${guildId}/temporary-voice`);
export const saveTemporaryVoiceSetup = (guildId: string, setup: Pick<TemporaryVoiceSetup, "triggerChannelId" | "categoryId" | "defaultUserLimit">) =>
  apiFetch<{ settings: TemporaryVoiceSetup }>(`/guilds/${guildId}/temporary-voice`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(setup),
  });

export type BotProfileSettings = {
  gID: string;
  nickname: string;
  avatarUrl: string;
  bannerUrl: string;
  bio: string;
  updatedBy: string;
  updatedAt: string;
};
export const getBotProfileSettings = (guildId: string) =>
  apiFetch<{ settings: BotProfileSettings | null; premium: boolean }>(`/guilds/${guildId}/bot-profile`);
export const saveBotProfileSettings = (guildId: string, changes: Pick<BotProfileSettings, "nickname" | "avatarUrl" | "bannerUrl" | "bio">) =>
  apiFetch<{ settings: BotProfileSettings }>(`/guilds/${guildId}/bot-profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
export const resetBotProfileSettings = (guildId: string) =>
  apiFetch<{ settings: BotProfileSettings }>(`/guilds/${guildId}/bot-profile`, { method: "DELETE" });

// Container APIs
export const getContainers = (guildId: string) => apiFetch<Container[]>(`/guilds/${guildId}/containers`);
export const getContainer = (guildId: string, containerId: string) => apiFetch<Container>(`/guilds/${guildId}/containers/${containerId}`);
export const createContainer = (guildId: string, container: { name: string; content: ContainerContent }) =>
  apiFetch<Container>(`/guilds/${guildId}/containers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(container) });
export const updateContainer = (guildId: string, containerId: string, container: { name?: string; content?: ContainerContent }) =>
  apiFetch<Container>(`/guilds/${guildId}/containers/${containerId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(container) });
export const deleteContainer = (guildId: string, containerId: string) =>
  apiFetch<{ deleted: boolean }>(`/guilds/${guildId}/containers/${containerId}`, { method: "DELETE" });

export const getGatekeeperStats = () => apiFetch<GatekeeperStats>("/stats");
export const getHealth = () => apiFetch<HealthResponse>("/health");
export const discordLoginUrl = () => `${API_BASE_URL}/auth/discord/login`;
export function avatarUrl(user: Me) {
  if (!user.avatar) {
    const index = (BigInt(user.id) >> 22n) % 6n;
    return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
  }
  const ext = user.avatar.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}`;
}
