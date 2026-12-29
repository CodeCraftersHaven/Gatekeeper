export interface SessionPayload {
    id: string;
    username: string;
    globalName: string | null;
    avatar: string | null;
    fingerprint: string;
    accessToken: string;
    refreshToken: string;
}

export interface PartialGuild {
    id: string;
    name: string;
    icon: string | null;
    owner: boolean;
    permissions: string;
    features: string[];
    bot_present?: boolean;
}

export interface DiscordUser {
    id: string;
    username: string;
    global_name: string | null;
    discriminator: string;
    avatar: string | null;
}

export interface DiscordGuild {
    id: string;
    name: string;
    icon: string | null;
    owner: boolean;
    permissions: string;
}

export interface DiscordChannel {
    id: string;
    name: string;
    type: number;
    parent_id: string | null;
    position?: number;
}

export interface TokenResponse {
    access_token: string;
    refresh_token: string;
    token_type: string;
    expires_in: number;
    scope: string;
}

export interface Me {
    id: string;
    username: string;
    globalName: string | null;
    avatar: string | null;
}

export interface Guild {
    id: string;
    name: string;
    icon: string | null;
    owner: boolean;
    administrator: boolean;
    botInGuild: boolean;
    inviteUrl: string | null;
}

export interface GuildChannel {
    id: string;
    name: string;
    type: number;
    parent_id: string | null;
    position?: number;
    categoryName?: string;
}

export interface GuildRole {
    id: string;
    name: string;
    color: number;
    position: number;
    managed: boolean;
}

export interface ReactionRoleEntry {
    id: string;
    roleId: string;
    emoji: string;
    roleName?: string;
}

export interface ReactionRolePanel {
    id: string;
    gID: string;
    messageId: string;
    channelId: string;
    title: string;
    description: string;
    entries: ReactionRoleEntry[];
}

export interface ReactionRoleResponse {
    panels: ReactionRolePanel[];
    channels: GuildChannel[];
    roles: GuildRole[];
}

export interface EconomyItemDefinition {
    id: string;
    serverId: string;
    item: string;
    game: "scavenger-hunt" | "fishing" | "farming";
    value: number;
}

export type StickyMode = "Text" | "Embed" | "Container";

export interface StickyMessage {
    id: string;
    channelId: string;
    messageId: string;
    mode: StickyMode;
    content: string;
    title: string;
    description: string;
    color: string;
}

export interface StickySettingsResponse {
    enabled: boolean;
    logsChannelId: string;
    stickies: StickyMessage[];
}

export type AvatarPosition = "left" | "middle" | "right";
export type WelcomeMode = "text" | "embed" | "image" | "container";

export interface GuildSettings {
    gID: string;
    gName: string;
    announcementsChannelId: string;
    liveAlertChannelId: string;
    rolesChannelId: string;
    modC: string;
    birthdayAnnounceChan: string;
    birthdayEnabled: boolean;
    countingChannel: string;
    countingEnabled: boolean;
    birthdayLogChannelId: string;
    gamingChannelId: string;
    taskLogsChannelId: string;
    verifiedRole: string;
    nonVerifiedRoleId: string;
    reactionMessageID: string;
    welcomeC: string;
    welcomeAvatarPosition: AvatarPosition;
    welcomeBackgroundUrl: string;
    welcomeMode: WelcomeMode;
    welcomeEmbedTitle: string;
    welcomeEmbedDescription: string;
    welcomeEmbedColor: string;
    welcomeEmbedAuthor: string;
    welcomeEmbedTimestamp: boolean;
    welcomeEmbedFields: string;
    welcomeContainerExtraText: string;
    welcomeContainerImageUrl: string;
    welcomeContainerGalleryUrls: string;
    welcomeContainerSeparators: boolean;
    botWelcomeMessage: string;
    botWelcomeMultiple: boolean;
    economyCurrencyName: string;
    economyBankName: string;
    economyCurrencyImageUrl: string;
    economyBankImageUrl: string;
    leaveC: string;
    leaveEnabled: boolean;
    introC: string;
    levelEnabled: boolean;
    levelChannel?: string;
    levelFirstReward: number;
    levelSecondReward: number;
    levelThirdReward: number;
    levelParticipantReward: number;
    statsAllChannel: string;
    statsUsersChannel: string;
    statsBotsChannel: string;
    statsCategoryId: string;
    statsUnverifiedChannel: string;
    statsUnverifiedCount?: number;
    statsCreateMissing?: boolean;
    statsAllName?: string;
    statsUsersName?: string;
    statsBotsName?: string;
    statsUnverifiedName?: string;
    verificationChannelId: string;
    verificationPanelMessageId: string;
    verificationMode: VerificationMode;
    verificationButtonLabel: string;
}

export type VerificationMode = 'button' | 'reaction' | 'password';

export interface GuildSettingsResponse {
    guild: Partial<GuildSettings> & Pick<GuildSettings, "gID" | "gName">;
    channels: GuildChannel[];
    roles: GuildRole[];
}

export interface GatekeeperStats {
    watchedServers: number;
    authorizedUsers: number;
    watchedMembers: number;
}

export interface HealthResponse {
    status: "healthy" | "degraded";
    timestamp: string;
    checks: {
        api: { status: "up" };
        bot: { status: "up" | "down"; latencyMs: number };
        database: { status: "up" | "down"; latencyMs: number };
    };
}

// Container Builder System
export interface ContainerContent {
    title?: string;
    description?: string;
    color?: string;
    image?: string;
    gallery?: string[];
    footer?: string;
    author?: string;
    components?: Record<string, any>[];
    blocks?: ContainerBlock[];
}

export interface Container {
    id: string;
    guildId: string;
    name: string;
    content: ContainerContent;
    createdBy: string;
    createdAt: Date;
    updatedAt: Date;
}

export interface ContainerBuilderOptions {
    guildId: string;
    userId: string;
}

export abstract class AbstractContainerBuilder {
    protected guildId: string;
    protected userId: string;
    protected container: ContainerContent;

    constructor(options: ContainerBuilderOptions) {
        this.guildId = options.guildId;
        this.userId = options.userId;
        this.container = {};
    }

    abstract setTitle(title: string): this;
    abstract setDescription(description: string): this;
    abstract setColor(color: string): this;
    abstract setImage(url: string): this;
    abstract setFooter(text: string): this;
    abstract setAuthor(name: string): this;
    abstract addGalleryImage(url: string): this;
    abstract removeGalleryImage(url: string): this;
    abstract clearGallery(): this;
    abstract build(): ContainerContent;
    abstract validate(): { valid: boolean; errors: string[] };
    abstract reset(): this;
}

export class ContainerBuilder extends AbstractContainerBuilder {
    private gallery: string[] = [];

    constructor(options: ContainerBuilderOptions) {
        super(options);
        this.reset();
    }

    setTitle(title: string): this {
        this.container.title = title;
        return this;
    }

    setDescription(description: string): this {
        this.container.description = description;
        return this;
    }

    setColor(color: string): this {
        if (!this.isValidHexColor(color)) {
            throw new Error(`Invalid color format: ${color}. Expected hex color (e.g., #5865F2)`);
        }
        this.container.color = color;
        return this;
    }

    setImage(url: string): this {
        if (!this.isValidUrl(url)) {
            throw new Error(`Invalid image URL: ${url}`);
        }
        this.container.image = url;
        return this;
    }

    setFooter(text: string): this {
        this.container.footer = text;
        return this;
    }

    setAuthor(name: string): this {
        this.container.author = name;
        return this;
    }

    addGalleryImage(url: string): this {
        if (!this.isValidUrl(url)) {
            throw new Error(`Invalid gallery image URL: ${url}`);
        }
        if (this.gallery.length >= 10) {
            throw new Error("Maximum 10 gallery images allowed");
        }
        this.gallery.push(url);
        this.container.gallery = this.gallery;
        return this;
    }

    removeGalleryImage(url: string): this {
        const index = this.gallery.indexOf(url);
        if (index > -1) {
            this.gallery.splice(index, 1);
            this.container.gallery = this.gallery;
        }
        return this;
    }

    clearGallery(): this {
        this.gallery = [];
        this.container.gallery = [];
        return this;
    }

    build(): ContainerContent {
        const validation = this.validate();
        if (!validation.valid) {
            throw new Error(`Container validation failed: ${validation.errors.join(", ")}`);
        }
        return { ...this.container };
    }

    validate(): { valid: boolean; errors: string[] } {
        const errors: string[] = [];

        if (!this.container.title && !this.container.description) {
            errors.push("Either title or description is required");
        }

        if (this.container.title && this.container.title.length > 256) {
            errors.push("Title must be 256 characters or less");
        }

        if (this.container.description && this.container.description.length > 4096) {
            errors.push("Description must be 4096 characters or less");
        }

        return {
            valid: errors.length === 0,
            errors,
        };
    }

    reset(): this {
        this.container = {
            title: undefined,
            description: undefined,
            color: "#5865F2",
            image: undefined,
            gallery: [],
            footer: undefined,
            author: undefined,
        };
        this.gallery = [];
        return this;
    }

    private isValidHexColor(color: string): boolean {
        return /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/.test(color);
    }

    private isValidUrl(url: string): boolean {
        try {
            new URL(url);
            return true;
        } catch {
            return false;
        }
    }
}

export type ContainerButtonStyle = "primary" | "secondary" | "success" | "danger" | "link";

export type ContainerBlock =
    | {
        id: string;
        type: "text";
        content: string;
    }
    | {
        id: string;
        type: "separator";
        divider: boolean;
        spacing: "small" | "large";
    }
    | {
        id: string;
        type: "section";
        texts: string[]; // Discord allows 1 to 3 TextDisplay components inside a Section
        accessory?:
        | {
            type: "thumbnail";
            url: string;
            description?: string;
            spoiler?: boolean;
        }
        | {
            type: "button";
            label: string;
            url: string;
            style: "link";
        }
        | {
            type: "button";
            label: string;
            customId: string;
            style: Exclude<ContainerButtonStyle, "link">;
        };
    }
    | {
        id: string;
        type: "gallery";
        items: Array<{
            url: string;
            description?: string;
            spoiler?: boolean;
        }>; // Discord allows 1 to 10 items per MediaGallery
    };