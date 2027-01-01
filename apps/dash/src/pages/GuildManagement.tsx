import { useEffect, useState } from "react";
import type { EconomyItemDefinition, GuildChannel, GuildRole, GuildSettings, ReactionRolePanel, StickyMessage, StickyMode, WelcomeMode } from "@gatekeeper/types";
import { Link, useParams } from "react-router-dom";
import { Navbar } from "../components/Navbar";
import { Spinner } from "../components/Spinner";
import { GuildNavigationMenu } from "../components/GuildNavigationMenu";
import { LevelingRanks } from "../components/LevelingRanks";
import { useAuth } from "../context/AuthContext";
import { Unauthorized } from "./Unauthorized";
import {
    ApiError,
    avatarUrl,
    getGuildSettings,
    getReactionRoles,
    createReactionRolePanel,
    deleteReactionRolePanel,
    createVerificationPanel,
    saveGuildSettings,
    disableGuildSystem,
    getEconomyItems,
    createEconomyItem,
    updateEconomyItem,
    deleteEconomyItem,
    getStickySettings,
    saveStickySettings,
    createStickyMessage,
    updateStickyMessage,
    deleteStickyMessage,
    deleteYoutubeUploadSetup,
    getYoutubeUploadSetup,
    saveYoutubeUploadSetup,
    type YoutubeUploadSetup,
    getTemporaryVoiceSetup,
    saveTemporaryVoiceSetup,
    getBotProfileSettings,
    saveBotProfileSettings,
    resetBotProfileSettings,
} from "../lib/api";

const defaultWelcomeBackgroundUrl = "https://i.imgur.com/Elc3vro.png";
const stickyEmbedTitle = "Sticky Message";
const defaultYoutubeMessageTemplate = "🎬 **{video_title}**\n🔗 {video_link}";

const channelFields: Array<{ key: keyof GuildSettings; label: string; description: string }> = [
    { key: "welcomeC", label: "Welcome messages", description: "Where new member welcome messages are sent." },
    { key: "leaveC", label: "Leave messages", description: "Where member departure messages are sent. Set to Not configured to disable." },
    { key: "introC", label: "Introductions", description: "Channel referenced by welcome messages." },
    { key: "rolesChannelId", label: "Roles", description: "Channel for role selection and role updates." },
    { key: "announcementsChannelId", label: "Announcements", description: "Primary community announcements channel." },
    { key: "liveAlertChannelId", label: "Live notifications", description: "Where live stream announcements are posted." },
    { key: "birthdayAnnounceChan", label: "Birthday announcements", description: "Where Gatekeeper announces birthdays." },
    { key: "birthdayLogChannelId", label: "Birthday logs", description: "Where birthday lists and checks are posted." },
    { key: "taskLogsChannelId", label: "Task logs", description: "Where scheduled task activity is recorded." },
    { key: "gamingChannelId", label: "Gaming", description: "Channel used for gaming features." },
    { key: "modC", label: "Moderation", description: "Channel used for moderation activity." },
    { key: "countingChannel", label: "Counting channel", description: "Where members maintain the community count." },
    { key: "levelChannel", label: "Rank-up notifications", description: "Where rank-up announcements are sent. If unset, message XP rank-ups use the member's current channel." },
];

const systemGroups = {
    welcome: {
        label: "Welcome",
        description: "Greet new members and customize their welcome experience.",
        fields: ["welcomeC"] as Array<keyof GuildSettings>,
    },
    birthdays: {
        label: "Birthdays",
        description: "Choose where Gatekeeper celebrates subscribed birthdays.",
        fields: ["birthdayAnnounceChan", "birthdayLogChannelId"] as Array<keyof GuildSettings>,
    },
    community: {
        label: "Community channels",
        description: "Connect Gatekeeper to the channels used by community features.",
        fields: ["introC", "announcementsChannelId", "liveAlertChannelId", "taskLogsChannelId", "gamingChannelId", "modC", "leaveC"] as Array<keyof GuildSettings>,
    },
    counting: {
        label: "Counting",
        description: "Choose the channel and activation state for the counting game.",
        fields: ["countingChannel"] as Array<keyof GuildSettings>,
    },
    serverStats: {
        label: "Server stats",
        description: "Configure visible voice-channel counters for all members, users, and bots.",
        fields: [] as Array<keyof GuildSettings>,
    },
    leveling: {
        label: "Leveling",
        description: "Award XP for chatting and let members climb the server leaderboard.",
        fields: ["levelChannel"] as Array<keyof GuildSettings>,
    },
    economy: {
        label: "Economy",
        description: "Customize the currency and bank shown by Gatekeeper.",
        fields: [] as Array<keyof GuildSettings>,
    },
    stickies: {
        label: "Sticky messages",
        description: "Keep multiple channel reminders visible as conversations move on.",
        fields: [] as Array<keyof GuildSettings>,
    },
    youtubeUploads: {
        label: "YouTube upload alerts",
        description: "Set up YouTube upload notifications and customize their message.",
        fields: [] as Array<keyof GuildSettings>,
    },
    botProfile: {
        label: "Bot profile",
        description: "Customize the bot's nickname, avatar, banner, and about me just for this server. Premium feature.",
        fields: [] as Array<keyof GuildSettings>,
    },
    temporaryVoice: {
        label: "Temporary voice channels",
        description: "Let members create private or public voice rooms by joining a trigger channel.",
        fields: [] as Array<keyof GuildSettings>,
    },
    reactionRoles: {
        label: "Reaction roles",
        description: "Create Discord embed menus that grant roles when members react.",
        fields: [] as Array<keyof GuildSettings>,
    },
    verification: {
        label: "Verification",
        description: "Create a reaction-based panel for new members to verify themselves.",
        fields: [] as Array<keyof GuildSettings>,
    },
} as const;

type SystemKey = keyof typeof systemGroups;
type StickyDraft = Omit<StickyMessage, "id" | "messageId"> & { id?: string };

const premiumSystems: ReadonlySet<SystemKey> = new Set(["youtubeUploads", "botProfile"]);

function PremiumNotice() {
    return (
        <div className="rounded-2xl border border-amber-400/20 bg-amber-400/10 p-5 text-sm text-amber-100">
            <p>This is a premium feature. Subscribe through Discord, then refresh this page to unlock it.</p>
            <div className="mt-4 flex flex-wrap gap-3">
                <a href={`https://discord.com/application-directory/${encodeURIComponent(import.meta.env.VITE_DISCORD_CLIENT_ID)}/store`} target="_blank" rel="noreferrer" className="rounded-lg bg-discord-blurple px-4 py-2.5 font-semibold text-white transition hover:bg-discord-blurple/90">Subscribe with Discord</a>
                <button type="button" disabled className="cursor-not-allowed rounded-lg border border-white/15 px-4 py-2.5 font-semibold text-slate-400 opacity-60">Stripe — coming soon</button>
            </div>
        </div>
    );
}

function channelOptionLabel(channel: GuildChannel) {
    const marker = channel.type === 2 || channel.type === 13 ? "🔊" : channel.type === 4 ? "▾" : channel.type === 15 ? "💬" : "#";
    return `${marker} ${channel.name}`;
}

function channelOptions(channels: GuildChannel[], allowedTypes: number[] = [0, 5], allowAllNonCategoryTypes = false) {
    const grouped = new Map<string, GuildChannel[]>();
    const uncategorized: GuildChannel[] = [];
    for (const channel of channels) {
        if (!channel.categoryName) {
            uncategorized.push(channel);
            continue;
        }
        const categoryChannels = grouped.get(channel.categoryName) ?? [];
        categoryChannels.push(channel);
        grouped.set(channel.categoryName, categoryChannels);
    }

    return (
        <>
            <option value="">Not configured</option>
            {uncategorized.map((channel) => <option key={channel.id} value={channel.id} disabled={channel.type === 4 || (!allowAllNonCategoryTypes && !allowedTypes.includes(channel.type))}>{channelOptionLabel(channel)}</option>)}
            {[...grouped.entries()].map(([category, categoryChannels]) => (
                <optgroup key={category} label={category}>
                    {categoryChannels.map((channel) => <option key={channel.id} value={channel.id} disabled={channel.type === 4 || (!allowAllNonCategoryTypes && !allowedTypes.includes(channel.type))}>{channelOptionLabel(channel)}</option>)}
                </optgroup>
            ))}
        </>
    );
}

function embedFieldsText(value: string) {
    try {
        const fields = JSON.parse(value || "[]") as Array<{ name?: string; value?: string; inline?: boolean }>;
        return fields.map((field) => `${field.name ?? ""} | ${field.value ?? ""}${field.inline ? " | inline" : ""}`).join("\n");
    } catch {
        return "";
    }
}

function embedFieldsJson(value: string) {
    return JSON.stringify(value.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
        const [name, fieldValue, inline] = line.split("|").map((part) => part.trim());
        return { name, value: fieldValue, inline: inline?.toLowerCase() === "inline" };
    }).filter((field) => field.name && field.value));
}

function stickyMessagePreview(sticky: StickyMessage) {
    const accentColor = /^#[0-9A-Fa-f]{6}$/.test(sticky.color) ? sticky.color : "#5865F2";
    if (sticky.mode === "Embed") {
        return <div className="mt-3 max-w-md overflow-hidden rounded border border-[#1e1f22] bg-[#2b2d31] text-sm text-[#dbdee1]">
            <div className="border-l-4 px-3 py-2.5" style={{ borderLeftColor: accentColor }}>
                <p className="font-semibold text-white">{stickyEmbedTitle}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-[#b5bac1]">{sticky.description || sticky.content}</p>
            </div>
        </div>;
    }
    if (sticky.mode === "Container") {
        return <div className="mt-3 max-w-md overflow-hidden rounded border border-[#1e1f22] bg-[#313338] text-sm text-[#dbdee1]">
            <div className="border-l-4 px-3 py-2.5" style={{ borderLeftColor: accentColor }}>
                <p className="font-bold text-white">{stickyEmbedTitle}</p>
                <div className="my-2 border-t border-white/15" />
                <p className="whitespace-pre-wrap break-words">{sticky.content}</p>
            </div>
        </div>;
    }
    return <p className="mt-2 max-w-md whitespace-pre-wrap break-words text-sm text-slate-300">{sticky.content}</p>;
}

export function GuildManagement() {
    const { guildId, system } = useParams();
    const { user } = useAuth();
    const activeSystem = system && system in systemGroups ? system as SystemKey : undefined;
    const [guildName, setGuildName] = useState("");
    const [channels, setChannels] = useState<GuildChannel[]>([]);
    const [settings, setSettings] = useState<Partial<GuildSettings>>({});
    const [botWelcomeMessages, setBotWelcomeMessages] = useState<string[]>([""]);
    const [error, setError] = useState<string | null>(null);
    const [reactionError, setReactionError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [unauthorized, setUnauthorized] = useState(false);
    const [backgroundImageFailed, setBackgroundImageFailed] = useState(false);
    const [reactionPanels, setReactionPanels] = useState<ReactionRolePanel[]>([]);
    const [reactionChannels, setReactionChannels] = useState<GuildChannel[]>([]);
    const [reactionRoles, setReactionRoles] = useState<GuildRole[]>([]);
    const [guildRoles, setGuildRoles] = useState<GuildRole[]>([]);
    const [reactionTitle, setReactionTitle] = useState("Choose your roles");
    const [reactionDescription, setReactionDescription] = useState("React below to add or remove a role.");
    const [reactionChannelId, setReactionChannelId] = useState("");
    const [reactionEntries, setReactionEntries] = useState<Array<{ roleId: string; emoji: string }>>([{ roleId: "", emoji: "🎮" }]);
    const [reactionSaving, setReactionSaving] = useState(false);
    const [verificationChannelId, setVerificationChannelId] = useState("");
    const [verificationExistingMessageId, setVerificationExistingMessageId] = useState("");
    const [verificationPassword, setVerificationPassword] = useState("");
    const [verificationVerifiedRole, setVerificationVerifiedRole] = useState("");
    const [verificationNonVerifiedRole, setVerificationNonVerifiedRole] = useState("");
    const [verificationSaving, setVerificationSaving] = useState(false);
    const [economyCurrencyName, setEconomyCurrencyName] = useState("Coins");
    const [economyBankName, setEconomyBankName] = useState("Bank");
    const [economyCurrencyImageUrl, setEconomyCurrencyImageUrl] = useState("");
    const [economyBankImageUrl, setEconomyBankImageUrl] = useState("");
    const [economyItems, setEconomyItems] = useState<EconomyItemDefinition[]>([]);
    const [newEconomyItem, setNewEconomyItem] = useState({ item: "", game: "scavenger-hunt" as EconomyItemDefinition["game"], value: 10 });
    const [statsAllName, setStatsAllName] = useState("Total Members");
    const [statsUsersName, setStatsUsersName] = useState("Users");
    const [statsBotsName, setStatsBotsName] = useState("Bots");
    const [statsUnverifiedName, setStatsUnverifiedName] = useState("");
    const [statsCreateMissing, setStatsCreateMissing] = useState(false);
    const [setupNotes, setSetupNotes] = useState<Record<string, string>>({});
    const [stickySettings, setStickySettings] = useState({ enabled: false, logsChannelId: "" });
    const [stickyMessages, setStickyMessages] = useState<StickyMessage[]>([]);
    const [stickyDraft, setStickyDraft] = useState<StickyDraft>({ channelId: "", mode: "Text", content: "", title: "", description: "", color: "#5865F2" });
    const [stickySaving, setStickySaving] = useState(false);
    const [youtubeSetup, setYoutubeSetup] = useState({
        channelId: "",
        youtubeChannelId: "",
        messageTemplate: defaultYoutubeMessageTemplate,
    });
    const [youtubeSubscription, setYoutubeSubscription] = useState<YoutubeUploadSetup | null>(null);
    const [youtubeLoading, setYoutubeLoading] = useState(false);
    const [youtubeAccess, setYoutubeAccess] = useState<{ guildId: string; premium: boolean } | null>(null);
    const [temporaryVoiceSetup, setTemporaryVoiceSetup] = useState({ triggerChannelId: "", categoryId: "", defaultUserLimit: 0 });
    const [botProfileDraft, setBotProfileDraft] = useState({ nickname: "", avatarUrl: "", bannerUrl: "", bio: "" });
    const [botProfileUpdatedAt, setBotProfileUpdatedAt] = useState<string | null>(null);
    const [botProfileAccess, setBotProfileAccess] = useState<{ guildId: string; premium: boolean } | null>(null);
    const [botProfileLoading, setBotProfileLoading] = useState(false);
    const youtubePremium = Boolean(youtubeAccess && youtubeAccess.guildId === guildId && youtubeAccess.premium);
    const botProfilePremium = Boolean(botProfileAccess && botProfileAccess.guildId === guildId && botProfileAccess.premium);

    useEffect(() => {
        if (!guildId) return;

        getGuildSettings(guildId)
            .then((response) => {
                setGuildName(response.guild.gName);
                setChannels(response.channels);
                setGuildRoles(response.roles);
                setSettings(response.guild);
                setVerificationChannelId(response.guild.verificationChannelId ?? "");
                setVerificationVerifiedRole(response.guild.verifiedRole ?? "");
                setVerificationNonVerifiedRole(response.guild.nonVerifiedRoleId ?? "");
                setStatsAllName(response.guild.statsAllName ?? "Total Members");
                setStatsUsersName(response.guild.statsUsersName ?? "Users");
                setStatsBotsName(response.guild.statsBotsName ?? "Bots");
                setStatsUnverifiedName(response.guild.statsUnverifiedChannel ? response.guild.statsUnverifiedName ?? "Unverified Users" : "");
                setEconomyCurrencyName(response.guild.economyCurrencyName ?? "Coins");
                setEconomyBankName(response.guild.economyBankName ?? "Bank");
                setEconomyCurrencyImageUrl(response.guild.economyCurrencyImageUrl ?? "");
                setEconomyBankImageUrl(response.guild.economyBankImageUrl ?? "");
                const storedMessages = String(response.guild.botWelcomeMessage ?? "")
                    .split(";")
                    .map((message) => message.trim())
                    .filter(Boolean);
                setBotWelcomeMessages(storedMessages.length ? storedMessages : [""]);
            })
            .catch((err) => {
                if (err instanceof ApiError && (err.status === 403 || err.status === 409)) {
                    setUnauthorized(true);
                    return;
                }
                setError(err instanceof ApiError ? err.message : "Failed to load guild settings.");
            })
            .finally(() => setLoading(false));

    }, [guildId]);

    useEffect(() => {
        if (!guildId || activeSystem !== "economy") return;
        getEconomyItems(guildId).then(setEconomyItems).catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load economy items."));
    }, [guildId, activeSystem]);

    useEffect(() => {
        if (!guildId || activeSystem !== "reactionRoles") {
            setReactionError(null);
            return;
        }

        getReactionRoles(guildId)
            .then((reactionResponse) => {
                setReactionPanels(reactionResponse.panels);
                setReactionChannels(reactionResponse.channels);
                setReactionRoles(reactionResponse.roles);
                setReactionChannelId(reactionResponse.channels.find((channel) => channel.type === 0 || channel.type === 5)?.id ?? "");
                setReactionError(null);
            })
            .catch((err) => {
                setReactionPanels([]);
                setReactionChannels([]);
                setReactionRoles([]);
                setReactionChannelId("");
                setReactionError(err instanceof ApiError ? err.message : "Failed to load reaction roles.");
            });
    }, [guildId, activeSystem]);

    useEffect(() => {
        if (!guildId || activeSystem !== "stickies") return;
        getStickySettings(guildId)
            .then((response) => {
                setStickySettings({ enabled: response.enabled, logsChannelId: response.logsChannelId });
                setStickyMessages(response.stickies);
                setStickyDraft((current) => ({ ...current, channelId: current.channelId || channels.find((channel) => channel.type === 0 || channel.type === 5)?.id || "" }));
            })
            .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load sticky messages."));
    }, [guildId, activeSystem, channels]);

    useEffect(() => {
        if (!guildId || activeSystem !== "youtubeUploads") return;
        let cancelled = false;
        setYoutubeAccess(null);
        setYoutubeLoading(true);
        getYoutubeUploadSetup(guildId)
            .then(({ subscription, premium }) => {
                if (cancelled) return;
                setYoutubeAccess({ guildId, premium });
                setYoutubeSubscription(subscription);
                if (subscription?.guildId === guildId) {
                    setYoutubeSetup({
                        channelId: subscription.channelId,
                        youtubeChannelId: subscription.youtubeChannelId,
                        messageTemplate: subscription.messageTemplate,
                    });
                } else if (!subscription) {
                    setYoutubeSetup({
                        channelId: channels.find((channel) => channel.type === 0 || channel.type === 5)?.id ?? "",
                        youtubeChannelId: "",
                        messageTemplate: defaultYoutubeMessageTemplate,
                    });
                }
            })
            .catch((err) => { if (!cancelled) setError(err instanceof ApiError ? err.message : "Failed to load YouTube upload setup."); })
            .finally(() => { if (!cancelled) setYoutubeLoading(false); });
        return () => { cancelled = true; };
    }, [guildId, activeSystem, channels]);

    useEffect(() => {
        if (!guildId || activeSystem !== "temporaryVoice") return;
        getTemporaryVoiceSetup(guildId)
            .then(({ settings: setup }) => setTemporaryVoiceSetup({
                triggerChannelId: setup?.triggerChannelId ?? "",
                categoryId: setup?.categoryId ?? "",
                defaultUserLimit: setup?.defaultUserLimit ?? 0,
            }))
            .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load temporary voice setup."));
    }, [guildId, activeSystem]);

    useEffect(() => {
        if (!guildId || activeSystem !== "botProfile") return;
        let cancelled = false;
        setBotProfileAccess(null);
        setBotProfileLoading(true);
        getBotProfileSettings(guildId)
            .then(({ settings, premium }) => {
                if (cancelled) return;
                setBotProfileAccess({ guildId, premium });
                setBotProfileDraft({
                    nickname: settings?.nickname ?? "",
                    avatarUrl: settings?.avatarUrl ?? "",
                    bannerUrl: settings?.bannerUrl ?? "",
                    bio: settings?.bio ?? "",
                });
                setBotProfileUpdatedAt(settings?.updatedAt ?? null);
            })
            .catch((err) => { if (!cancelled) setError(err instanceof ApiError ? err.message : "Failed to load the bot's profile settings."); })
            .finally(() => { if (!cancelled) setBotProfileLoading(false); });
        return () => { cancelled = true; };
    }, [guildId, activeSystem]);

    const welcomeBackgroundUrl = settings.welcomeBackgroundUrl?.trim() || defaultWelcomeBackgroundUrl;
    const previewBackgroundUrl = backgroundImageFailed ? defaultWelcomeBackgroundUrl : welcomeBackgroundUrl;
    const previewAvatarUrl = user ? avatarUrl(user) : "https://cdn.discordapp.com/embed/avatars/0.png";
    const avatarPosition = settings.welcomeAvatarPosition ?? "middle";
    const avatarPositionClass = avatarPosition === "left"
        ? "left-[18.5%]"
        : avatarPosition === "right"
            ? "left-[81.5%]"
            : "left-1/2";
    const welcomeChannel = channels.find((channel) => channel.id === settings.welcomeC);
    const introChannel = channels.find((channel) => channel.id === settings.introC);
    const rolesChannel = channels.find((channel) => channel.id === settings.rolesChannelId);
    const welcomePreviewMessage = (botWelcomeMessages[0]?.trim() || `👋 Welcome to ${guildName || "your server"}, {member}`)
        .replaceAll("{guild}", guildName || "your server")
        .replaceAll("{member}", `@${user?.username || "new-member"}`);
    const youtubePreviewMessage = youtubeSetup.messageTemplate
        .replaceAll("{video_title}", "A new video from the channel")
        .replaceAll("{video_link}", "https://www.youtube.com/watch?v=abcdefghijk");
    if (unauthorized) return <Unauthorized />;

    const updateSetting = (key: keyof GuildSettings, value: string | boolean | number) => {
        setSettings((current) => ({ ...current, [key]: value }));
        setNotice(null);
    };

    const save = async () => {
        if (!guildId) return;
        if (activeSystem === "youtubeUploads") {
            await saveYoutubeSetup();
            return;
        }
        if (activeSystem === "botProfile") {
            await saveBotProfile();
            return;
        }
        if (activeSystem === "temporaryVoice") {
            if (!guildId) return;
            setSaving(true);
            setError(null);
            setNotice(null);
            try {
                await saveTemporaryVoiceSetup(guildId, temporaryVoiceSetup);
                setNotice("Temporary voice channel setup saved.");
            } catch (err) {
                setError(err instanceof ApiError ? err.message : "Failed to save temporary voice setup.");
            } finally {
                setSaving(false);
            }
            return;
        }
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            if (activeSystem === "stickies") {
                await saveStickySettings(guildId, stickySettings);
                setNotice("Sticky settings saved.");
                return;
            }
            await saveGuildSettings(guildId, {
                ...settings,
                botWelcomeMessage: botWelcomeMessages.join("; "),
                economyCurrencyName,
                economyBankName,
                economyCurrencyImageUrl,
                economyBankImageUrl,
                statsCreateMissing,
                statsAllName,
                statsUsersName,
                statsBotsName,
                statsUnverifiedName,
            });
            setNotice("Guild settings saved.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to save guild settings.");
        } finally {
            setSaving(false);
        }
    };

    const saveStickyDraft = async () => {
        if (!guildId) return;
        setStickySaving(true);
        setError(null);
        setNotice(null);
        try {
            const { id, ...data } = stickyDraft;
            const payload = { ...data, title: data.mode === "Embed" ? stickyEmbedTitle : "" };
            const saved = id
                ? await updateStickyMessage(guildId, id, payload)
                : await createStickyMessage(guildId, payload);
            setStickyMessages((current) => id ? current.map((sticky) => sticky.id === id ? saved : sticky) : [...current, saved]);
            setStickySettings((current) => ({ ...current, enabled: true }));
            setStickyDraft({ channelId: data.channelId, mode: "Text", content: "", title: "", description: "", color: "#5865F2" });
            setNotice(id ? "Sticky message updated." : "Sticky message posted.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to save sticky message.");
        } finally {
            setStickySaving(false);
        }
    };

    const saveYoutubeSetup = async () => {
        if (!guildId || !youtubePremium) return;
        if (youtubeSubscription && youtubeSubscription.guildId !== guildId) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            const { subscription } = await saveYoutubeUploadSetup(guildId, youtubeSetup);
            setYoutubeSubscription(subscription);
            setYoutubeSetup({
                channelId: subscription.channelId,
                youtubeChannelId: subscription.youtubeChannelId,
                messageTemplate: subscription.messageTemplate,
            });
            setNotice("YouTube upload alert saved.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to save YouTube upload setup.");
        } finally {
            setSaving(false);
        }
    };

    const removeYoutubeSetup = async () => {
        if (!guildId || !window.confirm("Remove your YouTube upload alert from this server?")) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            await deleteYoutubeUploadSetup(guildId);
            setYoutubeSubscription(null);
            setYoutubeSetup({
                channelId: channels.find((channel) => channel.type === 0 || channel.type === 5)?.id ?? "",
                youtubeChannelId: "",
                messageTemplate: defaultYoutubeMessageTemplate,
            });
            setNotice("YouTube upload alert removed.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to remove YouTube upload setup.");
        } finally {
            setSaving(false);
        }
    };

    const saveBotProfile = async () => {
        if (!guildId || !botProfilePremium) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            const { settings } = await saveBotProfileSettings(guildId, botProfileDraft);
            setBotProfileDraft({
                nickname: settings.nickname,
                avatarUrl: settings.avatarUrl,
                bannerUrl: settings.bannerUrl,
                bio: settings.bio,
            });
            setBotProfileUpdatedAt(settings.updatedAt);
            setNotice("Bot profile saved for this server.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to save the bot's profile settings.");
        } finally {
            setSaving(false);
        }
    };

    const resetBotProfile = async () => {
        if (!guildId || !botProfilePremium || !window.confirm("Reset the bot's nickname, avatar, banner, and about me back to their defaults in this server?")) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            const { settings } = await resetBotProfileSettings(guildId);
            setBotProfileDraft({
                nickname: settings.nickname,
                avatarUrl: settings.avatarUrl,
                bannerUrl: settings.bannerUrl,
                bio: settings.bio,
            });
            setBotProfileUpdatedAt(settings.updatedAt);
            setNotice("Bot profile reset to its default in this server.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to reset the bot's profile settings.");
        } finally {
            setSaving(false);
        }
    };

    const removeSticky = async (stickyId: string) => {
        if (!guildId || !window.confirm("Delete this sticky message?")) return;
        try {
            await deleteStickyMessage(guildId, stickyId);
            setStickyMessages((current) => current.filter((sticky) => sticky.id !== stickyId));
            if (stickyDraft.id === stickyId) setStickyDraft((current) => ({ ...current, id: undefined }));
            setNotice("Sticky message deleted.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to delete sticky message.");
        }
    };

    const disableSystem = async () => {
        if (!guildId || !activeSystem) return;
        if (!window.confirm(`Disable ${systemGroups[activeSystem].label}? This removes its stored configuration.`)) return;
        setSaving(true);
        setError(null);
        setNotice(null);
        try {
            await disableGuildSystem(guildId, activeSystem);
            setNotice(activeSystem === "temporaryVoice"
                ? `${systemGroups[activeSystem].label} disabled. Existing rooms will close when empty.`
                : `${systemGroups[activeSystem].label} disabled and removed.`);
            if (activeSystem !== "temporaryVoice") window.location.reload();
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to disable system.");
        } finally {
            setSaving(false);
        }
    };

    const updateBotWelcomeMessage = (index: number, value: string) => {
        setBotWelcomeMessages((current) => {
            const next = [...current];
            next[index] = value;
            return next;
        });
        setNotice(null);
    };

    const setMultipleBotWelcomeMessages = (enabled: boolean) => {
        updateSetting("botWelcomeMultiple", enabled);
        if (enabled) {
            setBotWelcomeMessages((current) => current.length > 1 ? current : [...current, ""]);
        } else {
            setBotWelcomeMessages((current) => [current[0] ?? ""]);
        }
    };

    const saveReactionPanel = async () => {
        if (!guildId || !reactionChannelId || reactionEntries.some((entry) => !entry.roleId || !entry.emoji.trim())) return;
        setReactionSaving(true);
        try {
            const created = await createReactionRolePanel(guildId, { channelId: reactionChannelId, title: reactionTitle, description: reactionDescription, entries: reactionEntries });
            setReactionPanels((current) => [...current, created.panel]);
            setNotice("Reaction role embed created.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to create reaction role embed.");
        } finally {
            setReactionSaving(false);
        }
    };

    const removeReactionPanel = async (panelId: string) => {
        if (!guildId) return;
        try {
            await deleteReactionRolePanel(guildId, panelId);
            setReactionPanels((current) => current.filter((panel) => panel.id !== panelId));
            setNotice("Reaction role embed deleted.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to delete reaction role embed.");
        }
    };

    const saveVerificationPanel = async () => {
        if (!guildId || !verificationChannelId || !verificationVerifiedRole || !verificationNonVerifiedRole) {
            setError("Choose a verification channel, verified role, and non-verified role first.");
            return;
        }
        if (settings.verificationMode === "password" && !settings.verificationPanelMessageId && !verificationPassword.trim()) {
            setError("Enter a verification password before saving password mode.");
            return;
        }
        setVerificationSaving(true);
        setError(null);
        try {
            const result = await createVerificationPanel(guildId, { channelId: verificationChannelId, verifiedRole: verificationVerifiedRole, nonVerifiedRoleId: verificationNonVerifiedRole, mode: settings.verificationMode ?? "reaction", messageId: verificationExistingMessageId.trim() || undefined, password: settings.verificationMode === "password" ? verificationPassword.trim() || undefined : undefined, buttonLabel: String(settings.verificationButtonLabel ?? "Verify with password").trim() });
            setSettings((current) => ({ ...current, verifiedRole: verificationVerifiedRole, nonVerifiedRoleId: verificationNonVerifiedRole, verificationPanelMessageId: "created" }));
            setVerificationPassword("");
            setNotice(result.updated ? "Verification method updated." : "Verification panel created.");
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to create verification panel.");
        } finally {
            setVerificationSaving(false);
        }
    };

    return (
        <div className="dashboard-page min-h-screen bg-[radial-gradient(circle_at_top,_#1a1d29,_#0b0d12)]">
            <Navbar />
            <main className="mx-auto max-w-6xl px-6 py-10">
                {guildId && <GuildNavigationMenu guildId={guildId} showSystemsLink={Boolean(activeSystem)} />}

                {loading && <div className="flex items-center gap-3 py-20 text-slate-400"><Spinner /> Loading guild settings…</div>}
                {error && <div className="mt-8 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
                {reactionError && !loading && (
                    <div className="mt-4 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                        {reactionError}
                    </div>
                )}

                {!loading && !error && (
                    <>
                        <header className="mt-8 flex flex-col justify-between gap-5 border-b border-white/10 pb-8 sm:flex-row sm:items-end">
                            <div>
                                {!activeSystem && <span className="text-xs font-semibold uppercase tracking-[0.25em] text-discord-green">Guild control</span>}
                                <h1 className="mt-3 text-3xl font-semibold text-white">{activeSystem ? systemGroups[activeSystem].label : guildName}</h1>
                                {activeSystem && premiumSystems.has(activeSystem) && <span className="mt-3 inline-block rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-xs font-semibold text-amber-200">Premium</span>}
                                <p className="mt-2 text-slate-400">{activeSystem ? systemGroups[activeSystem].description : "Configure Gatekeeper systems and the channels they use."}</p>
                            </div>
                            <div className="flex flex-wrap justify-end gap-3">
                                {activeSystem && activeSystem !== "youtubeUploads" && activeSystem !== "botProfile" && <button type="button" onClick={() => void disableSystem()} disabled={saving} className="rounded-lg border border-red-400/40 px-5 py-2.5 text-sm font-semibold text-red-300 transition hover:border-red-300 hover:text-red-200 disabled:cursor-wait disabled:opacity-60">Disable system</button>}
                                <button type="button" onClick={() => void save()} disabled={saving || (activeSystem === "youtubeUploads" && (youtubeLoading || !youtubePremium || Boolean(youtubeSubscription && youtubeSubscription.guildId !== guildId))) || (activeSystem === "botProfile" && (botProfileLoading || !botProfilePremium))} className="rounded-lg bg-discord-green px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-discord-green/90 disabled:cursor-not-allowed disabled:opacity-60">
                                    {saving ? "Saving…" : "Save changes"}
                                </button>
                            </div>
                        </header>

                        {notice && <div className="mt-6 rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

                        {!activeSystem && <section className="mt-8 grid auto-rows-fr gap-4 md:grid-cols-3">
                            {(Object.entries(systemGroups) as Array<[SystemKey, (typeof systemGroups)[SystemKey]]>).map(([key, group]) => (
                                <Link key={key} to={`/dashboard/guilds/${guildId}/${key}`} className="group flex flex-col rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:border-discord-green/60 hover:bg-white/[0.08]">
                                    <span className="text-xs font-semibold uppercase tracking-[0.2em] text-discord-green">System <span className="holiday-icon" aria-hidden="true" /></span>
                                    <span className="mt-3 block text-lg font-semibold text-white">{group.label}</span>
                                    {premiumSystems.has(key) && <span className="mt-2 self-start rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-xs font-semibold text-amber-200">Premium</span>}
                                    <span className="mt-2 block text-sm leading-6 text-slate-400">{group.description}</span>
                                    <span className="mt-auto block pt-5 text-sm font-semibold text-slate-300 transition group-hover:text-white">Open settings <span aria-hidden="true">→</span></span>
                                </Link>
                            ))}
                            <Link to={`/dashboard/guilds/${guildId}/containers`} className="group flex flex-col rounded-2xl border border-white/10 bg-white/5 p-5 transition hover:border-discord-green/60 hover:bg-white/[0.08]">
                                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-discord-green">Message builder <span className="holiday-icon" aria-hidden="true" /></span>
                                <span className="mt-3 block text-lg font-semibold text-white">Container Creator</span>
                                <span className="mt-2 block text-sm leading-6 text-slate-400">Build reusable Discord containers from text, sections, galleries, and separators with a live preview.</span>
                                <span className="mt-auto block pt-5 text-sm font-semibold text-slate-300 transition group-hover:text-white">Open creator <span aria-hidden="true">→</span></span>
                            </Link>
                        </section>}

                        {activeSystem && activeSystem !== "reactionRoles" && activeSystem !== "stickies" && activeSystem !== "youtubeUploads" && activeSystem !== "botProfile" && <section className="mt-8 grid gap-5 md:grid-cols-2">
                            {channelFields.filter((field) => systemGroups[activeSystem].fields.includes(field.key)).map((field) => (
                                <label key={field.key} className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                    <span className="block font-semibold text-white">{field.label}</span>
                                    <span className="mt-1 block text-sm text-slate-400">{field.description}</span>
                                    <select
                                        value={String(settings[field.key] ?? "")}
                                        onChange={(event) => updateSetting(field.key, event.target.value)}
                                        className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white outline-none transition focus:border-discord-blurple"
                                    >
                                        {channelOptions(channels, [0, 5], field.key === "introC")}
                                    </select>
                                    {((activeSystem === "welcome" && field.key === "welcomeC") || activeSystem === "birthdays" || (activeSystem === "counting" && field.key === "countingChannel")) && <textarea
                                        value={setupNotes[field.key] ?? ""}
                                        onChange={(event) => setSetupNotes((current) => ({ ...current, [field.key]: event.target.value }))}
                                        rows={2}
                                        placeholder={`Setup note for ${field.label.toLowerCase()}`}
                                        className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white"
                                    />}
                                </label>
                            ))}
                            {activeSystem === "welcome" && <label className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <span className="block font-semibold text-white">Welcome avatar position</span>
                                <span className="mt-1 block text-sm text-slate-400">Choose where the member avatar appears in the welcome image.</span>
                                <select
                                    value={settings.welcomeAvatarPosition ?? "middle"}
                                    onChange={(event) => updateSetting("welcomeAvatarPosition", event.target.value)}
                                    className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white outline-none transition focus:border-discord-blurple"
                                >
                                    <option value="left">Left</option>
                                    <option value="middle">Middle</option>
                                    <option value="right">Right</option>
                                </select>
                            </label>}
                        </section>}

                        {activeSystem === "temporaryVoice" && <section className="mt-8 max-w-3xl space-y-5">
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Room creator setup</h2>
                                <p className="mt-1 text-sm leading-6 text-slate-400">Members join the trigger channel to create a temporary voice channel and are moved into it. The room owner gets an in-channel control panel for access, capacity, moderators, and room status. Saving also enables @everyone and the bot on the trigger channel while preserving other role/member overwrites.</p>
                                <label className="mt-5 block text-sm text-slate-300">Trigger voice channel
                                    <select value={temporaryVoiceSetup.triggerChannelId} onChange={(event) => setTemporaryVoiceSetup((current) => ({ ...current, triggerChannelId: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                        <option value="">Choose a voice channel</option>
                                        {channels.filter((channel) => channel.type === 2).map((channel) => <option key={channel.id} value={channel.id}>{channelOptionLabel(channel)}</option>)}
                                    </select>
                                </label>
                                <label className="mt-4 block text-sm text-slate-300">Category for created rooms (optional)
                                    <select value={temporaryVoiceSetup.categoryId} onChange={(event) => setTemporaryVoiceSetup((current) => ({ ...current, categoryId: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                        <option value="">Same level as trigger channel</option>
                                        {channels.filter((channel) => channel.type === 4).map((channel) => <option key={channel.id} value={channel.id}>{channel.name}</option>)}
                                    </select>
                                </label>
                                <label className="mt-4 block text-sm text-slate-300">Default room capacity
                                    <input type="number" min={0} max={99} value={temporaryVoiceSetup.defaultUserLimit} onChange={(event) => setTemporaryVoiceSetup((current) => ({ ...current, defaultUserLimit: Number(event.target.value) }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <span className="mt-1 block text-xs text-slate-400">0 means unlimited. Owners can change capacity for their room.</span>
                                </label>
                                <p className="mt-5 rounded-lg border border-white/10 bg-black/10 p-3 text-xs leading-5 text-slate-400">You can also configure this feature from the bot’s <code>/setup</code> command. Existing rooms are left alone when the system is disabled and are deleted automatically once empty.</p>
                            </div>
                        </section>}

                        {activeSystem === "reactionRoles" && <section className="mt-8 grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">New reaction role embed</h2>
                                <p className="mt-1 text-sm text-slate-400">Create one Discord message with multiple emoji-to-role mappings.</p>
                                <select value={reactionChannelId} onChange={(event) => setReactionChannelId(event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    <option value="">Choose a channel</option>
                                    {reactionChannels.map((channel) => <option key={channel.id} value={channel.id} disabled={channel.type !== 0 && channel.type !== 5}>{channelOptionLabel(channel)}</option>)}
                                </select>
                                <input value={reactionTitle} onChange={(event) => setReactionTitle(event.target.value)} placeholder="Embed title" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <textarea value={reactionDescription} onChange={(event) => setReactionDescription(event.target.value)} placeholder="Embed description" rows={3} className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <div className="mt-4 space-y-3">
                                    {reactionEntries.map((entry, index) => <div key={index} className="grid grid-cols-[72px_1fr] gap-2">
                                        <input value={entry.emoji} onChange={(event) => setReactionEntries((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, emoji: event.target.value } : item))} placeholder="🎮" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-center text-white" />
                                        <select value={entry.roleId} onChange={(event) => setReactionEntries((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, roleId: event.target.value } : item))} className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white"><option value="">Choose a role</option>{reactionRoles.map((role) => <option key={role.id} value={role.id}>@{role.name}</option>)}</select>
                                    </div>)}
                                </div>
                                {reactionEntries.length < 20 && <button type="button" onClick={() => setReactionEntries((current) => [...current, { roleId: "", emoji: "" }])} className="mt-3 text-sm font-semibold text-discord-green">+ Add another reaction</button>}
                                <button type="button" onClick={() => void saveReactionPanel()} disabled={reactionSaving} className="mt-5 w-full rounded-lg bg-discord-green px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{reactionSaving ? "Posting embed…" : "Post reaction role embed"}</button>
                            </div>
                            <div className="overflow-hidden rounded-2xl border border-[#1e1f22] bg-[#313338] text-[#dbdee1] shadow-xl">
                                <div className="flex items-center gap-2 border-b border-[#1e1f22] bg-[#2b2d31] px-4 py-3"><span className="text-xl text-[#949ba4]">#</span><span className="font-semibold text-white">{reactionChannels.find((channel) => channel.id === reactionChannelId)?.name || "roles"}</span><span className="ml-auto text-xs text-[#949ba4]">Example message</span></div>
                                <div className="flex gap-3 p-5"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#5865f2] font-bold text-white">P</div><div><div className="flex items-center gap-2"><span className="font-semibold text-white">Gatekeeper</span><span className="rounded bg-[#5865f2] px-1 py-0.5 text-[0.65rem] font-semibold text-white">BOT</span></div><h3 className="mt-2 text-lg font-semibold text-white">{reactionTitle || "Choose your roles"}</h3><p className="mt-1 whitespace-pre-wrap text-sm text-[#b5bac1]">{reactionDescription || "React below to add or remove a role."}</p><div className="mt-4 flex flex-wrap gap-2">{reactionEntries.filter((entry) => entry.emoji.trim()).map((entry, index) => <span key={index} className="rounded bg-[#2b2d31] px-2 py-1 text-lg">{entry.emoji}</span>)}</div></div></div>
                            </div>
                            {reactionPanels.length > 0 && <div className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-4"><h3 className="font-semibold text-white">Posted panels</h3><div className="mt-3 space-y-2">{reactionPanels.map((panel) => <div key={panel.id} className="flex items-center justify-between gap-3 text-sm"><span className="truncate text-slate-300">{panel.title}</span><div className="flex shrink-0 items-center gap-3"><span className="font-mono text-xs text-discord-green">{panel.id}</span><button type="button" onClick={() => void removeReactionPanel(panel.id)} className="text-xs font-semibold text-red-300 hover:text-red-200">Delete</button></div></div>)}</div></div>}
                        </section>}

                        {activeSystem === "economy" && <section className="mt-8 max-w-2xl space-y-5">
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Economy customization</h2>
                                <p className="mt-1 text-sm text-slate-400">Choose the names and optional images used for currency and bank balances.</p>
                                <label className="mt-4 block text-sm text-slate-300">Currency name<input value={economyCurrencyName} onChange={(event) => setEconomyCurrencyName(event.target.value)} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                                <label className="mt-4 block text-sm text-slate-300">Bank name<input value={economyBankName} onChange={(event) => setEconomyBankName(event.target.value)} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                                <label className="mt-4 block text-sm text-slate-300">Currency image URL<input type="url" value={economyCurrencyImageUrl} onChange={(event) => setEconomyCurrencyImageUrl(event.target.value)} placeholder="https://example.com/currency.png" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                                <label className="mt-4 block text-sm text-slate-300">Bank image URL<input type="url" value={economyBankImageUrl} onChange={(event) => setEconomyBankImageUrl(event.target.value)} placeholder="https://example.com/bank.png" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Server item catalog</h2>
                                <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_9rem_7rem_auto]">
                                    <input value={newEconomyItem.item} onChange={(event) => setNewEconomyItem((current) => ({ ...current, item: event.target.value }))} placeholder="Item name" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <select value={newEconomyItem.game} onChange={(event) => setNewEconomyItem((current) => ({ ...current, game: event.target.value as EconomyItemDefinition["game"] }))} className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white"><option value="scavenger-hunt">Scavenger</option><option value="fishing">Fishing</option><option value="farming">Farming</option></select>
                                    <input type="number" min={1} value={newEconomyItem.value} onChange={(event) => setNewEconomyItem((current) => ({ ...current, value: Number(event.target.value) }))} className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <button type="button" onClick={() => { if (!guildId || !newEconomyItem.item.trim()) return; void createEconomyItem(guildId, newEconomyItem).then((item) => { setEconomyItems((current) => [...current.filter((entry) => entry.id !== item.id), item]); setNewEconomyItem({ item: "", game: "scavenger-hunt", value: 10 }); }).catch((err) => setError(err instanceof ApiError ? err.message : "Failed to add economy item.")); }} className="rounded-lg bg-discord-green px-3 py-2 text-sm font-semibold text-white">Add</button>
                                </div>
                                <div className="mt-5 space-y-2">
                                    {economyItems.map((item) => <div key={item.id} className="grid items-center gap-2 sm:grid-cols-[1fr_9rem_7rem_auto]">
                                        <span className="text-sm text-white">{item.item}</span>
                                        <select value={item.game} onChange={(event) => { if (!guildId) return; void updateEconomyItem(guildId, item.id, { game: event.target.value as EconomyItemDefinition["game"] }).then((updated) => setEconomyItems((current) => current.map((entry) => entry.id === updated.id ? updated : entry))).catch((err) => setError(err instanceof ApiError ? err.message : "Failed to update economy item.")); }} className="rounded-lg border border-white/15 bg-[#121722] px-2 py-2 text-xs text-white"><option value="scavenger-hunt">Scavenger</option><option value="fishing">Fishing</option><option value="farming">Farming</option></select>
                                        <input type="number" min={1} value={item.value} onChange={(event) => { if (!guildId) return; void updateEconomyItem(guildId, item.id, { value: Number(event.target.value) }).then((updated) => setEconomyItems((current) => current.map((entry) => entry.id === updated.id ? updated : entry))).catch((err) => setError(err instanceof ApiError ? err.message : "Failed to update economy item.")); }} className="rounded-lg border border-white/15 bg-[#121722] px-2 py-2 text-xs text-white" />
                                        <button type="button" onClick={() => { if (!guildId) return; void deleteEconomyItem(guildId, item.id).then(() => setEconomyItems((current) => current.filter((entry) => entry.id !== item.id))).catch((err) => setError(err instanceof ApiError ? err.message : "Failed to delete economy item.")); }} className="text-xs font-semibold text-red-300 hover:text-red-200">Remove</button>
                                    </div>)}
                                </div>
                            </div>
                        </section>}

                        {activeSystem === "stickies" && <section className="mt-8 space-y-5">
                            <div className="grid gap-5 md:grid-cols-2">
                                <label className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                    <span className="block font-semibold text-white">Sticky system</span>
                                    <span className="mt-1 block text-sm text-slate-400">Enable or pause all sticky messages in this server.</span>
                                    <span className="mt-4 flex items-center gap-3 text-sm text-slate-200"><input type="checkbox" checked={stickySettings.enabled} onChange={(event) => setStickySettings((current) => ({ ...current, enabled: event.target.checked }))} className="h-5 w-5 accent-discord-green" />Enabled</span>
                                </label>
                                <label className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                    <span className="block font-semibold text-white">Log channel</span>
                                    <span className="mt-1 block text-sm text-slate-400">Startup checks report missing sticky messages here.</span>
                                    <select value={stickySettings.logsChannelId} onChange={(event) => setStickySettings((current) => ({ ...current, logsChannelId: event.target.value }))} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                        <option value="">Choose a channel</option>
                                        {channels.map((channel) => <option key={channel.id} value={channel.id} disabled={channel.type !== 0 && channel.type !== 5}>{channelOptionLabel(channel)}</option>)}
                                    </select>
                                </label>
                            </div>

                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div><h2 className="font-semibold text-white">{stickyDraft.id ? "Edit sticky message" : "Create sticky message"}</h2><p className="mt-1 text-sm text-slate-400">The sticky is reposted after every five member messages in its channel.</p></div>
                                    {stickyDraft.id && <button type="button" onClick={() => setStickyDraft({ channelId: stickyDraft.channelId, mode: "Text", content: "", title: "", description: "", color: "#5865F2" })} className="text-sm text-slate-300 hover:text-white">Cancel edit</button>}
                                </div>
                                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                                    <label className="text-sm text-slate-300">Channel<select value={stickyDraft.channelId} onChange={(event) => setStickyDraft((current) => ({ ...current, channelId: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white"><option value="">Choose a channel</option>{channels.map((channel) => <option key={channel.id} value={channel.id} disabled={channel.type !== 0 && channel.type !== 5}>{channelOptionLabel(channel)}</option>)}</select></label>
                                    <label className="text-sm text-slate-300">Format<select value={stickyDraft.mode} onChange={(event) => setStickyDraft((current) => ({ ...current, mode: event.target.value as StickyMode }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white"><option value="Text">Regular message</option><option value="Embed">Embed</option><option value="Container">Container</option></select></label>
                                </div>
                                {stickyDraft.mode === "Text" && <label className="mt-3 block text-sm text-slate-300">Message<textarea value={stickyDraft.content} onChange={(event) => setStickyDraft((current) => ({ ...current, content: event.target.value }))} maxLength={2000} rows={3} placeholder="Write the message to keep visible" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>}
                                {stickyDraft.mode === "Embed" && <div className="mt-3 grid gap-3 sm:grid-cols-[auto_1fr_auto]">
                                    <div className="text-sm text-slate-300"><span>Fixed title</span><p className="mt-2 rounded-lg border border-white/10 bg-[#121722] px-3 py-2.5 text-white">{stickyEmbedTitle}</p></div>
                                    <label className="text-sm text-slate-300">Description<textarea value={stickyDraft.description} onChange={(event) => setStickyDraft((current) => ({ ...current, description: event.target.value }))} maxLength={4096} rows={2} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                                    <label className="text-sm text-slate-300">Color<input type="color" value={stickyDraft.color} onChange={(event) => setStickyDraft((current) => ({ ...current, color: event.target.value }))} className="mt-2 block h-11 w-16 cursor-pointer rounded border border-white/15 bg-[#121722] p-1" /></label>
                                </div>}
                                {stickyDraft.mode === "Container" && <div className="mt-3 grid gap-3 sm:grid-cols-[auto_1fr_auto]">
                                    <div className="text-sm text-slate-300"><span>Fixed title</span><p className="mt-2 rounded-lg border border-white/10 bg-[#121722] px-3 py-2.5 text-white">{stickyEmbedTitle}</p></div>
                                    <label className="text-sm text-slate-300">Container text<textarea value={stickyDraft.content} onChange={(event) => setStickyDraft((current) => ({ ...current, content: event.target.value }))} maxLength={4000} rows={3} placeholder="Write the message to keep visible" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" /></label>
                                    <label className="text-sm text-slate-300">Accent color<input type="color" value={stickyDraft.color} onChange={(event) => setStickyDraft((current) => ({ ...current, color: event.target.value }))} className="mt-2 block h-11 w-16 cursor-pointer rounded border border-white/15 bg-[#121722] p-1" /></label>
                                </div>}
                                <button type="button" onClick={() => void saveStickyDraft()} disabled={stickySaving || !stickyDraft.channelId} className="mt-4 rounded-lg bg-discord-green px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">{stickySaving ? "Posting…" : stickyDraft.id ? "Save sticky" : "Post sticky"}</button>
                            </div>

                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Configured messages <span className="text-sm font-normal text-slate-400">({stickyMessages.length})</span></h2>
                                {stickyMessages.length ? <div className="mt-4 divide-y divide-white/10">{stickyMessages.map((sticky) => <div key={sticky.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                                    <div className="min-w-0 flex-1"><p className="font-medium text-white">{sticky.mode} in #{channels.find((channel) => channel.id === sticky.channelId)?.name ?? "unknown-channel"}</p>{stickyMessagePreview(sticky)}</div>
                                    <div className="flex shrink-0 gap-3"><button type="button" onClick={() => setStickyDraft({ id: sticky.id, channelId: sticky.channelId, mode: sticky.mode, content: sticky.content, title: sticky.title, description: sticky.description, color: sticky.color })} className="text-sm font-semibold text-discord-green hover:text-white">Edit</button><button type="button" onClick={() => void removeSticky(sticky.id)} className="text-sm font-semibold text-red-300 hover:text-red-200">Delete</button></div>
                                </div>)}</div> : <p className="mt-2 text-sm text-slate-400">No sticky messages configured.</p>}
                            </div>
                        </section>}

                        {activeSystem === "youtubeUploads" && <section className="mt-8 space-y-5">
                            {!youtubeLoading && youtubeAccess?.guildId === guildId && !youtubePremium && <PremiumNotice />}
                            {youtubeLoading ? <div className="flex items-center gap-3 py-8 text-slate-400"><Spinner /> Loading YouTube alert setup…</div> : youtubeSubscription && youtubeSubscription.guildId !== guildId ? (
                                <div className="rounded-2xl border border-amber-400/20 bg-amber-400/10 p-5 text-sm text-amber-100">
                                    Your YouTube alert is already configured in another server ({youtubeSubscription.guildId}). Remove it there before setting it up here.
                                </div>
                            ) : <>
                                <div className="grid gap-5 lg:grid-cols-2">
                                    <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                      <fieldset disabled={!youtubePremium} className="disabled:opacity-60">
                                        <h2 className="font-semibold text-white">{youtubeSubscription ? "Edit your YouTube alert" : "Set up a YouTube alert"}</h2>
                                        <p className="mt-1 text-sm text-slate-400">Choose a YouTube channel and where new uploads should be posted. Each user can configure alerts in one server.</p>
                                        <label className="mt-4 block text-sm text-slate-300">YouTube channel ID, URL, or handle
                                            <input value={youtubeSetup.youtubeChannelId} onChange={(event) => setYoutubeSetup((current) => ({ ...current, youtubeChannelId: event.target.value }))} placeholder="UC…, youtube.com/@handle, or @handle" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" />
                                        </label>
                                        <label className="mt-4 block text-sm text-slate-300">Destination channel
                                            <select value={youtubeSetup.channelId} onChange={(event) => setYoutubeSetup((current) => ({ ...current, channelId: event.target.value }))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                                <option value="">Choose a channel</option>
                                                {channels.filter((channel) => channel.type === 0 || channel.type === 5).map((channel) => <option key={channel.id} value={channel.id}>{channelOptionLabel(channel)}</option>)}
                                            </select>
                                        </label>
                                        <label className="mt-4 block text-sm text-slate-300">Notification message
                                            <textarea value={youtubeSetup.messageTemplate} onChange={(event) => setYoutubeSetup((current) => ({ ...current, messageTemplate: event.target.value }))} maxLength={2000} rows={5} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 font-mono text-sm text-white" />
                                        </label>
                                        <p className="mt-2 text-xs leading-5 text-slate-400">Use <code className="text-discord-green">{"{video_title}"}</code> and <code className="text-discord-green">{"{video_link}"}</code> where you want the new upload&apos;s title and link. Mentions in the message will not ping members.</p>
                                      </fieldset>
                                        {youtubeSubscription && <button type="button" onClick={() => void removeYoutubeSetup()} disabled={saving} className="mt-5 rounded-lg border border-red-400/40 px-4 py-2.5 text-sm font-semibold text-red-300 hover:border-red-300 disabled:opacity-60">Remove alert setup</button>}
                                    </div>

                                    <div className="overflow-hidden self-start rounded-2xl border border-[#1e1f22] bg-[#313338] text-[#dbdee1] shadow-xl">
                                        <div className="flex items-center gap-2 border-b border-[#1e1f22] bg-[#2b2d31] px-4 py-3"><span className="text-xl text-[#949ba4]">#</span><span className="font-semibold text-white">{channels.find((channel) => channel.id === youtubeSetup.channelId)?.name || "youtube-alerts"}</span><span className="ml-auto text-xs text-[#949ba4]">Live preview</span></div>
                                        <div className="flex gap-3 p-5"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#5865f2] font-bold text-white">G</div><div className="min-w-0"><div className="flex items-center gap-2"><span className="font-semibold text-white">Gatekeeper</span><span className="rounded bg-[#5865f2] px-1 py-0.5 text-[0.65rem] font-semibold text-white">BOT</span></div><p className="mt-2 whitespace-pre-wrap break-words text-sm text-[#dbdee1]">{youtubePreviewMessage || <span className="text-[#949ba4]">Your message preview will appear here.</span>}</p></div></div>
                                    </div>
                                </div>
                            </>}
                        </section>}

                        {activeSystem === "botProfile" && <section className="mt-8 space-y-5">
                            {botProfileLoading ? <div className="flex items-center gap-3 py-8 text-slate-400"><Spinner /> Loading bot profile…</div> : <>
                                {botProfileAccess?.guildId === guildId && !botProfilePremium && <PremiumNotice />}
                                <div className="grid gap-5 lg:grid-cols-2">
                                    <fieldset disabled={!botProfilePremium} className="rounded-2xl border border-white/10 bg-white/5 p-5 disabled:opacity-60">
                                        <h2 className="font-semibold text-white">Profile for this server</h2>
                                        <p className="mt-1 text-sm text-slate-400">Overrides the bot's nickname, avatar, banner, and about me only in this server. Leave a field blank to use the bot's default.</p>
                                        <label className="mt-4 block text-sm text-slate-300">Nickname
                                            <input value={botProfileDraft.nickname} onChange={(event) => setBotProfileDraft((current) => ({ ...current, nickname: event.target.value }))} maxLength={32} placeholder="Gatekeeper" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" />
                                        </label>
                                        <label className="mt-4 block text-sm text-slate-300">Avatar image URL
                                            <input value={botProfileDraft.avatarUrl} onChange={(event) => setBotProfileDraft((current) => ({ ...current, avatarUrl: event.target.value }))} placeholder="https://example.com/avatar.png" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" />
                                        </label>
                                        <label className="mt-4 block text-sm text-slate-300">Banner image URL
                                            <input value={botProfileDraft.bannerUrl} onChange={(event) => setBotProfileDraft((current) => ({ ...current, bannerUrl: event.target.value }))} placeholder="https://example.com/banner.png" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-white" />
                                        </label>
                                        <label className="mt-4 block text-sm text-slate-300">About me
                                            <textarea value={botProfileDraft.bio} onChange={(event) => setBotProfileDraft((current) => ({ ...current, bio: event.target.value }))} maxLength={190} rows={4} placeholder="What the bot does in this server…" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                        </label>
                                        {botProfileUpdatedAt && <p className="mt-3 text-xs text-slate-500">Last saved {new Date(botProfileUpdatedAt).toLocaleString()}.</p>}
                                        <button type="button" onClick={() => void resetBotProfile()} disabled={saving} className="mt-5 rounded-lg border border-red-400/40 px-4 py-2.5 text-sm font-semibold text-red-300 hover:border-red-300 disabled:opacity-60">Reset to default</button>
                                    </fieldset>

                                    <div className="self-start rounded-2xl border border-[#1e1f22] bg-[#313338] text-[#dbdee1] shadow-xl">
                                        {botProfileDraft.bannerUrl && <img src={botProfileDraft.bannerUrl} alt="" className="h-24 w-full rounded-t-2xl object-cover" />}
                                        <div className="flex items-start gap-3 p-5">
                                            <img
                                                src={botProfileDraft.avatarUrl || "https://cdn.discordapp.com/embed/avatars/0.png"}
                                                alt=""
                                                className={`h-16 w-16 shrink-0 rounded-full object-cover ${botProfileDraft.bannerUrl ? "-mt-10 border-4 border-[#313338]" : ""}`}
                                            />
                                            <div className="min-w-0 pt-1">
                                                <div className="flex items-center gap-2">
                                                    <span className="font-semibold text-white">{botProfileDraft.nickname || "Gatekeeper"}</span>
                                                    <span className="rounded bg-[#5865f2] px-1 py-0.5 text-[0.65rem] font-semibold text-white">BOT</span>
                                                </div>
                                                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-[#dbdee1]">{botProfileDraft.bio || <span className="text-[#949ba4]">No about me set for this server.</span>}</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </>}
                        </section>}

                        {activeSystem === "birthdays" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <label className="flex items-center justify-between gap-4">
                                <span>
                                    <span className="block font-semibold text-white">Birthday announcements</span>
                                    <span className="mt-1 block text-sm text-slate-400">Allow Gatekeeper to announce subscribed users&apos; birthdays here.</span>
                                </span>
                                <input
                                    type="checkbox"
                                    checked={Boolean(settings.birthdayEnabled)}
                                    onChange={(event) => updateSetting("birthdayEnabled", event.target.checked)}
                                    className="h-5 w-5 accent-discord-green"
                                />
                            </label>
                        </section>}

                        {activeSystem === "counting" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <label className="flex items-center justify-between gap-4">
                                <span>
                                    <span className="block font-semibold text-white">Counting system</span>
                                    <span className="mt-1 block text-sm text-slate-400">Allow members to use the configured counting channel.</span>
                                </span>
                                <input
                                    type="checkbox"
                                    checked={Boolean(settings.countingEnabled)}
                                    onChange={(event) => updateSetting("countingEnabled", event.target.checked)}
                                    className="h-5 w-5 accent-discord-green"
                                />
                            </label>
                        </section>}

                        {activeSystem === "serverStats" && <section className="mt-5 space-y-5">
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Server stats voice channels</h2>
                                <p className="mt-1 text-sm text-slate-400">Total members includes users, unverified members, and bots. Members with the configured non-verified role are counted separately from other users, even if they have other roles.</p>
                                <div className="mt-4 grid gap-4 md:grid-cols-3">
                                    {([["statsAllChannel", "Total Members"], ["statsUsersChannel", "Users"], ["statsBotsChannel", "Bots"]] as Array<[keyof GuildSettings, string]>).map(([key, label]) => <label key={key} className="block text-sm text-slate-300">{label}
                                        <select value={String(settings[key] ?? "")} onChange={(event) => updateSetting(key, event.target.value)} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                            {channelOptions(channels, [2])}
                                        </select>
                                    </label>)}
                                </div>
                                <label className="mt-4 block text-sm text-slate-300">Unverified users channel (optional)
                                    <select value={String(settings.statsUnverifiedChannel ?? "")} onChange={(event) => { updateSetting("statsUnverifiedChannel", event.target.value); if (!event.target.value) setStatsUnverifiedName(""); }} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                        {channelOptions(channels, [2])}
                                    </select>
                                    <span className="mt-1 block text-xs text-slate-500">Current count: {settings.statsUnverifiedCount ?? 0}. Choose an existing channel, or leave unconfigured.</span>
                                </label>
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Create missing channels</h2>
                                <p className="mt-1 text-sm text-slate-400">Set the channel name prefixes; the live count is appended automatically. The category stays at the top of the channel list.</p>
                                <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
                                    <input value={statsAllName} onChange={(event) => setStatsAllName(event.target.value)} placeholder="Total Members" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <input value={statsUsersName} onChange={(event) => setStatsUsersName(event.target.value)} placeholder="Users" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <input value={statsBotsName} onChange={(event) => setStatsBotsName(event.target.value)} placeholder="Bots" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <input value={statsUnverifiedName} onChange={(event) => setStatsUnverifiedName(event.target.value)} placeholder="Unverified Users (optional)" aria-label="Unverified users channel name (optional)" className="rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                </div>
                                <label className="mt-4 flex items-center gap-3 text-sm text-slate-300"><input type="checkbox" checked={statsCreateMissing} onChange={(event) => setStatsCreateMissing(event.target.checked)} className="h-5 w-5 accent-discord-green" />Create any missing channels when saving</label>
                                <p className="mt-3 text-xs text-slate-500">Configure the verified and non-verified roles in your guild settings before creating channels.</p>
                            </div>
                        </section>}

                        {activeSystem === "verification" && <section className="mt-5 grid gap-5 md:grid-cols-2">
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5 md:col-span-2">
                                <h2 className="font-semibold text-white">Verification method</h2>
                                <select value={settings.verificationMode ?? "reaction"} onChange={(event) => updateSetting("verificationMode", event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white sm:max-w-md">
                                    <option value="reaction">React to agree to the rules</option>
                                    <option value="button">One-click Verify button</option>
                                    <option value="password">Password verification</option>
                                </select>
                                <p className="mt-2 text-sm text-slate-400">Password mode uses a password set here. Share it with members through your rules or another private method. Save the verification method to apply button label changes.</p>
                                {settings.verificationMode === "password" && <>
                                    <label className="mt-4 block text-sm text-slate-300">Button label<input type="text" maxLength={80} value={String(settings.verificationButtonLabel ?? "Verify with password")} onChange={(event) => updateSetting("verificationButtonLabel", event.target.value)} placeholder="Verify with password" className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white sm:max-w-md" /></label>
                                    <label className="mt-4 block text-sm text-slate-300">{settings.verificationPanelMessageId ? "New verification password (optional)" : "Verification password"}<input type="password" autoComplete="new-password" maxLength={100} value={verificationPassword} onChange={(event) => setVerificationPassword(event.target.value)} placeholder={settings.verificationPanelMessageId ? "Leave blank to keep the current password" : "Enter a server password"} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white sm:max-w-md" /></label>
                                </>}
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Verification channel</h2>
                                <p className="mt-1 text-sm text-slate-400">Where the verification panel will be posted.</p>
                                <select value={verificationChannelId} onChange={(event) => setVerificationChannelId(event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    {channelOptions(channels)}
                                </select>
                                {!settings.verificationPanelMessageId && <>
                                    <input value={verificationExistingMessageId} onChange={(event) => setVerificationExistingMessageId(event.target.value)} placeholder="Existing bot message ID (optional)" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                    <p className="mt-2 text-xs text-slate-500">Leave blank to create a new panel. Existing messages must have been sent by the bot.</p>
                                </>}
                                <textarea value={setupNotes.verificationChannelId ?? ""} onChange={(event) => setSetupNotes((current) => ({ ...current, verificationChannelId: event.target.value }))} rows={2} placeholder="Setup note for verification channel" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Intro channel</h2>
                                <p className="mt-1 text-sm text-slate-400">Where verified members are directed to introduce themselves.</p>
                                <select value={String(settings.introC ?? "")} onChange={(event) => updateSetting("introC", event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    {channelOptions(channels, [0, 5], true)}
                                </select>
                                <textarea value={setupNotes.introC ?? ""} onChange={(event) => setSetupNotes((current) => ({ ...current, introC: event.target.value }))} rows={2} placeholder="Setup note for intro channel" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Roles channel</h2>
                                <p className="mt-1 text-sm text-slate-400">Where verified members are directed to choose roles.</p>
                                <select value={String(settings.rolesChannelId ?? "")} onChange={(event) => updateSetting("rolesChannelId", event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    {channelOptions(channels)}
                                </select>
                                <textarea value={setupNotes.rolesChannelId ?? ""} onChange={(event) => setSetupNotes((current) => ({ ...current, rolesChannelId: event.target.value }))} rows={2} placeholder="Setup note for roles channel" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Verified role</h2>
                                <p className="mt-1 text-sm text-slate-400">Role granted after a member completes verification.</p>
                                <select value={verificationVerifiedRole} onChange={(event) => setVerificationVerifiedRole(event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    <option value="">Choose a role</option>{guildRoles.map((role) => <option key={role.id} value={role.id}>@{role.name}</option>)}
                                </select>
                                <textarea value={setupNotes.verifiedRole ?? ""} onChange={(event) => setSetupNotes((current) => ({ ...current, verifiedRole: event.target.value }))} rows={2} placeholder="Setup note for verified role" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                            </div>
                            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                                <h2 className="font-semibold text-white">Non-verified role</h2>
                                <p className="mt-1 text-sm text-slate-400">Role removed when a member becomes verified.</p>
                                <select value={verificationNonVerifiedRole} onChange={(event) => setVerificationNonVerifiedRole(event.target.value)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                    <option value="">Choose a role</option>{guildRoles.map((role) => <option key={role.id} value={role.id}>@{role.name}</option>)}
                                </select>
                                <textarea value={setupNotes.nonVerifiedRoleId ?? ""} onChange={(event) => setSetupNotes((current) => ({ ...current, nonVerifiedRoleId: event.target.value }))} rows={2} placeholder="Setup note for non-verified role" className="mt-3 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                            </div>
                            <div className="md:col-span-2">
                                <p className="text-sm text-slate-400">{settings.verificationMode === "password" ? "Members enter the password configured above." : settings.verificationMode === "button" ? "Members click Verify to unlock the server." : "Members react to agree to the rules and unlock the server."}</p>
                            </div>
                            <button type="button" onClick={() => void saveVerificationPanel()} disabled={verificationSaving} className="mt-5 rounded-lg bg-discord-green px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{verificationSaving ? "Saving verification…" : settings.verificationPanelMessageId ? "Save verification method" : "Create verification panel"}</button>
                        </section>}

                        {activeSystem === "leveling" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <label className="flex items-center justify-between gap-4">
                                <span>
                                    <span className="block font-semibold text-white">Leveling system</span>
                                    <span className="mt-1 block text-sm text-slate-400">Award XP for chatting and enable the /leveling level, rank, and leaderboard commands.</span>
                                </span>
                                <input
                                    type="checkbox"
                                    checked={Boolean(settings.levelEnabled)}
                                    onChange={(event) => updateSetting("levelEnabled", event.target.checked)}
                                    className="h-5 w-5 accent-discord-green"
                                />
                            </label>
                            <div className="mt-5 grid gap-3 sm:grid-cols-2">
                                {([["levelFirstReward", "1st place XP", 1200], ["levelSecondReward", "2nd place XP", 900], ["levelThirdReward", "3rd place XP", 700], ["levelParticipantReward", "Top 10 participation coins", 100]] as Array<[keyof GuildSettings, string, number]>).map(([key, label, fallback]) => <label key={key} className="block text-sm text-slate-300">{label}<input type="number" min={0} value={Number(settings[key] ?? fallback)} onChange={(event) => updateSetting(key, Number(event.target.value))} className="mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" /></label>)}
                            </div>
                        </section>}

                        {activeSystem === "leveling" && guildId && <LevelingRanks guildId={guildId} />}

                        {activeSystem === "welcome" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <h2 className="font-semibold text-white">Welcome format</h2>
                            <p className="mt-1 text-sm text-slate-400">Preview and choose how new members receive the welcome.</p>
                            <select value={settings.welcomeMode ?? "image"} onChange={(event) => updateSetting("welcomeMode", event.target.value as WelcomeMode)} className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white">
                                <option value="text">Regular message</option>
                                <option value="embed">Embed</option>
                                <option value="image">Image welcome</option>
                                <option value="container">Editable container</option>
                            </select>
                            {settings.welcomeMode === "embed" && <div className="mt-4 space-y-3">
                                <input value={settings.welcomeEmbedTitle ?? ""} onChange={(event) => updateSetting("welcomeEmbedTitle", event.target.value)} placeholder="Embed title" className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <textarea value={settings.welcomeEmbedDescription ?? ""} onChange={(event) => updateSetting("welcomeEmbedDescription", event.target.value)} placeholder="Embed description. Use {member} and {guild}." rows={4} className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <input value={settings.welcomeEmbedAuthor ?? ""} onChange={(event) => updateSetting("welcomeEmbedAuthor", event.target.value)} placeholder="Author name (optional)" className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <textarea value={embedFieldsText(settings.welcomeEmbedFields ?? "[]")} onChange={(event) => updateSetting("welcomeEmbedFields", embedFieldsJson(event.target.value))} placeholder="Fields: Name | Value | inline" rows={4} className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <label className="flex items-center gap-3 text-sm text-slate-300"><input type="checkbox" checked={Boolean(settings.welcomeEmbedTimestamp)} onChange={(event) => updateSetting("welcomeEmbedTimestamp", event.target.checked)} className="h-5 w-5 accent-discord-green" />Add timestamp</label>
                                <label className="block text-sm text-slate-300">Embed color<input type="color" value={settings.welcomeEmbedColor ?? "#5865F2"} onChange={(event) => updateSetting("welcomeEmbedColor", event.target.value)} className="mt-2 h-10 w-full rounded-lg bg-[#121722]" /></label>
                                <div className="rounded-lg border-l-4 p-4" style={{ borderColor: settings.welcomeEmbedColor ?? "#5865F2" }}><h3 className="font-semibold text-white">{settings.welcomeEmbedTitle || "Welcome!"}</h3><p className="mt-2 whitespace-pre-wrap text-sm text-slate-300">{(settings.welcomeEmbedDescription || welcomePreviewMessage).replaceAll("{member}", `@${user?.username || "new-member"}`).replaceAll("{guild}", guildName || "your server")}</p></div><button type="button" className="mt-4 rounded-[3px] bg-[#4e5058] px-3 py-1.5 text-sm font-medium text-white">👋 Wave to say hi!</button>
                            </div>}
                            {settings.welcomeMode === "text" && <div className="mt-4 rounded-lg bg-[#121722] p-4 text-sm text-slate-200">{welcomePreviewMessage}<button type="button" className="mt-4 block rounded-[3px] bg-[#4e5058] px-3 py-1.5 text-sm font-medium text-white">👋 Wave to say hi!</button></div>}
                            {settings.welcomeMode === "container" && <div className="mt-4 rounded-xl border border-white/15 bg-[#1e1f22] p-4 text-sm text-slate-200"><div className="rounded-lg border border-white/10 bg-[#313338] p-4">{welcomePreviewMessage}<button type="button" className="mt-4 block rounded-[3px] bg-[#4e5058] px-3 py-1.5 text-sm font-medium text-white">👋 Wave to say hi!</button></div></div>}
                            {settings.welcomeMode === "container" && <div className="mt-4 space-y-3">
                                <textarea value={settings.welcomeContainerExtraText ?? ""} onChange={(event) => updateSetting("welcomeContainerExtraText", event.target.value)} placeholder="Extra container text" rows={3} className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <input value={settings.welcomeContainerImageUrl ?? ""} onChange={(event) => updateSetting("welcomeContainerImageUrl", event.target.value)} placeholder="Single image URL (optional)" className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <textarea value={settings.welcomeContainerGalleryUrls ?? ""} onChange={(event) => updateSetting("welcomeContainerGalleryUrls", event.target.value)} placeholder="Gallery image URLs, one per line" rows={3} className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white" />
                                <label className="flex items-center gap-3 text-sm text-slate-300"><input type="checkbox" checked={settings.welcomeContainerSeparators !== false} onChange={(event) => updateSetting("welcomeContainerSeparators", event.target.checked)} className="h-5 w-5 accent-discord-green" />Use separators between container sections</label>
                            </div>}
                        </section>}

                        {activeSystem === "welcome" && (settings.welcomeMode ?? "image") === "image" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <label htmlFor="welcome-background" className="block font-semibold text-white">Welcome background image</label>
                            <span className="mt-1 block text-sm text-slate-400">Use a publicly accessible HTTPS image URL. Leave blank to use Gatekeeper&apos;s default.</span>
                            <input
                                id="welcome-background"
                                type="url"
                                value={settings.welcomeBackgroundUrl ?? ""}
                                onChange={(event) => {
                                    setBackgroundImageFailed(false);
                                    updateSetting("welcomeBackgroundUrl", event.target.value);
                                }}
                                placeholder="https://example.com/welcome-background.png"
                                className="mt-4 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-discord-blurple"
                            />
                            <div className="mt-5 overflow-hidden rounded-xl border border-[#1e1f22] bg-[#313338] text-[#dbdee1] shadow-xl">
                                <div className="flex items-center gap-2 border-b border-[#1e1f22] bg-[#2b2d31] px-4 py-3">
                                    <span className="text-xl text-[#949ba4]">#</span>
                                    <span className="font-semibold text-white">{welcomeChannel?.name || "welcome"}</span>
                                    <span className="ml-auto text-xs text-[#949ba4]">Example message</span>
                                </div>
                                <div className="p-4 sm:p-5">
                                    <div className="flex gap-3">
                                        <img src="/favicon.ico" alt="Gatekeeper bot avatar" className="mt-0.5 h-10 w-10 shrink-0 rounded-full bg-[#5865f2] object-cover" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                                <span className="font-semibold text-white">Gatekeeper</span>
                                                <span className="rounded bg-[#5865f2] px-1 py-0.5 text-[0.65rem] font-semibold uppercase text-white">BOT</span>
                                                <span className="text-xs text-[#949ba4]">Today at 12:00 PM</span>
                                            </div>
                                            <p className="mt-1 whitespace-pre-wrap break-words text-[0.95rem] leading-6 text-[#dbdee1]">{welcomePreviewMessage}</p>
                                            <p className="mt-1 text-[0.8rem] leading-5 text-[#b5bac1]">You may now go to <span className="text-[#00a8fc]">#{introChannel?.name || "introductions"}</span> to introduce yourself and <span className="text-[#00a8fc]">#{rolesChannel?.name || "roles"}</span> to get some roles!</p>
                                        </div>
                                    </div>
                                    <div className="relative mt-4 aspect-[1024/500] w-full overflow-hidden rounded-md bg-[#1e1f22]">
                                        <img src={previewBackgroundUrl} alt="Welcome background preview" className="absolute inset-0 h-full w-full object-cover" onError={() => setBackgroundImageFailed(true)} />
                                        <div className="absolute inset-0 bg-black/10" />
                                        <img
                                            src={previewAvatarUrl}
                                            alt="Your avatar in the welcome preview"
                                            className={`absolute top-1/2 h-[34%] aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-white object-cover shadow-lg transition-[left] duration-200 ${avatarPositionClass}`}
                                        />
                                        <div className={`absolute top-[82%] -translate-x-1/2 text-center text-[clamp(0.65rem,2vw,1.1rem)] font-semibold text-[#2d4a22] drop-shadow-[0_0_5px_rgba(255,255,255,0.8)] transition-[left] duration-200 ${avatarPositionClass}`}>
                                            Member #42
                                        </div>
                                    </div>
                                    <button type="button" className="mt-3 rounded-[3px] bg-[#4e5058] px-3 py-1.5 text-sm font-medium text-white">
                                        👋 Wave to say hi!
                                    </button>
                                </div>
                            </div>
                            <span className="mt-2 block text-xs text-slate-500">This Discord-style preview includes the greeting, image, and wave button Gatekeeper sends.</span>
                        </section>}

                        {activeSystem === "welcome" && settings.welcomeMode !== "embed" && <section className="mt-5 rounded-2xl border border-white/10 bg-white/5 p-5">
                            <span className="mt-3 block font-semibold text-white">{settings.welcomeMode === "container" ? "Container content" : settings.welcomeMode === "text" ? "Regular message" : "Image welcome message"}</span>
                            <span className="mt-1 block text-sm text-slate-400">Edit the content sent with this welcome format.</span>
                            <label className="mt-4 flex items-center gap-3 text-sm text-slate-300">
                                <input
                                    type="checkbox"
                                    checked={Boolean(settings.botWelcomeMultiple)}
                                    onChange={(event) => setMultipleBotWelcomeMessages(event.target.checked)}
                                    className="h-5 w-5 accent-discord-green"
                                />
                                Add multiple messages and choose randomly
                            </label>
                            <div className="mt-4 space-y-3">
                                {botWelcomeMessages.map((message, index) => (
                                    <input
                                        key={index}
                                        type="text"
                                        value={message}
                                        onChange={(event) => updateBotWelcomeMessage(index, event.target.value)}
                                        placeholder={["Welcome to our community, {member}!", "We are glad to have you here, {member}.", "Make yourself at home, {member}!", "Say hello to the community, {member}.", "Enjoy your stay, {member}!"][index]}
                                        className="w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-600 focus:border-discord-blurple"
                                    />
                                ))}
                            </div>
                            {Boolean(settings.botWelcomeMultiple) && botWelcomeMessages.length < 5 && (
                                <button
                                    type="button"
                                    onClick={() => setBotWelcomeMessages((current) => [...current, ""])}
                                    title="Add another welcome message"
                                    aria-label="Add another welcome message"
                                    className="mt-3 grid h-9 w-9 place-items-center rounded-lg border border-white/15 text-xl text-slate-300 transition hover:border-discord-green hover:text-white"
                                >
                                    +
                                </button>
                            )}
                        </section>}

                    </>
                )}
            </main>
        </div>
    );
}
