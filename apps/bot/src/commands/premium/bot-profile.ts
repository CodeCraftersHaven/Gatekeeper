import { commandModule, CommandType } from "@sern/handler";
import { ApplicationCommandOptionType, MessageFlags, PermissionFlagsBits } from "discord.js";
import {
    applyBotProfile,
    BOT_PROFILE_BIO_MAX_LENGTH,
    BOT_PROFILE_NICKNAME_MAX_LENGTH,
    hasPremiumAccess,
    replyPremiumRequired,
    validateBotProfileChanges,
    type BotProfileChanges,
} from "#utils";
import { IntegrationContextType, publishConfig } from "#plugins";

const resetChoices = [
    { name: "Everything", value: "all" },
    { name: "Nickname", value: "nickname" },
    { name: "Avatar", value: "avatar" },
    { name: "Banner", value: "banner" },
    { name: "About me", value: "bio" },
] as const;

export default commandModule({
    type: CommandType.Slash,
    plugins: [
        publishConfig({
            contexts: [IntegrationContextType.GUILD],
            integrationTypes: ["Guild"],
            defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
        }),
    ],
    description: "Customize this server's nickname, avatar, banner, and about me for the bot.",
    options: [
        {
            name: "view",
            description: "Show the bot's profile customization for this server.",
            type: ApplicationCommandOptionType.Subcommand,
        },
        {
            name: "set",
            description: "Update the bot's nickname, avatar, banner, and/or about me for this server.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "nickname",
                    description: "Display name shown for the bot in this server",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    min_length: 1,
                    max_length: BOT_PROFILE_NICKNAME_MAX_LENGTH,
                },
                {
                    name: "avatar_url",
                    description: "Direct image URL for the bot's per-server avatar",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    max_length: 512,
                },
                {
                    name: "banner_url",
                    description: "Direct image URL for the bot's per-server banner",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    max_length: 512,
                },
                {
                    name: "bio",
                    description: "About me text shown on the bot's per-server profile",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    max_length: BOT_PROFILE_BIO_MAX_LENGTH,
                },
            ],
        },
        {
            name: "reset",
            description: "Reset the bot's per-server profile back to its global default.",
            type: ApplicationCommandOptionType.Subcommand,
            options: [
                {
                    name: "field",
                    description: "What to reset (defaults to everything)",
                    type: ApplicationCommandOptionType.String,
                    required: false,
                    choices: [...resetChoices],
                },
            ],
        },
    ],
    async execute(ctx, { deps: { prisma } }) {
        if (!ctx.guild) {
            return ctx.reply({
                content: "This command can only be used inside a server.",
                flags: MessageFlags.Ephemeral,
            });
        }

        if (!(await hasPremiumAccess(prisma, ctx.user.id, ctx.guild.id))) {
            return replyPremiumRequired(ctx.interaction, "Per-server bot profile customization is a premium feature. Use `/premium subscribe` to get premium.");
        }

        const subcommand = ctx.options.getSubcommand();

        if (subcommand === "view") {
            const stored = await prisma.botProfileSettings.findUnique({ where: { gID: ctx.guild.id } });
            if (!stored || (!stored.nickname && !stored.avatarUrl && !stored.bannerUrl && !stored.bio)) {
                return ctx.reply({
                    content: "The bot is using its default profile in this server. Use `/bot-profile set` to customize it.",
                    flags: MessageFlags.Ephemeral,
                });
            }

            return ctx.reply({
                embeds: [{
                    title: "Bot profile for this server",
                    color: 0x5865f2,
                    fields: [
                        { name: "Nickname", value: stored.nickname || "Default", inline: true },
                        { name: "Avatar", value: stored.avatarUrl ? `[Image](${stored.avatarUrl})` : "Default", inline: true },
                        { name: "Banner", value: stored.bannerUrl ? `[Image](${stored.bannerUrl})` : "Default", inline: true },
                        { name: "About me", value: stored.bio || "Default" },
                    ],
                    ...(stored.avatarUrl ? { thumbnail: { url: stored.avatarUrl } } : {}),
                    ...(stored.bannerUrl ? { image: { url: stored.bannerUrl } } : {}),
                    ...(stored.updatedBy ? { footer: { text: "Last updated by a server admin" } } : {}),
                }],
                flags: MessageFlags.Ephemeral,
            });
        }

        const changes: BotProfileChanges = subcommand === "reset"
            ? (() => {
                const field = ctx.options.getString("field") ?? "all";
                const resetAll: BotProfileChanges = { nickname: null, avatarUrl: null, bannerUrl: null, bio: null };
                if (field === "all") return resetAll;
                if (field === "nickname") return { nickname: null };
                if (field === "avatar") return { avatarUrl: null };
                if (field === "banner") return { bannerUrl: null };
                return { bio: null };
            })()
            : {
                ...(ctx.options.getString("nickname") !== null ? { nickname: ctx.options.getString("nickname") } : {}),
                ...(ctx.options.getString("avatar_url") !== null ? { avatarUrl: ctx.options.getString("avatar_url") } : {}),
                ...(ctx.options.getString("banner_url") !== null ? { bannerUrl: ctx.options.getString("banner_url") } : {}),
                ...(ctx.options.getString("bio") !== null ? { bio: ctx.options.getString("bio") } : {}),
            };

        if (Object.keys(changes).length === 0) {
            return ctx.reply({
                content: "Provide at least one field to update: nickname, avatar_url, banner_url, or bio.",
                flags: MessageFlags.Ephemeral,
            });
        }

        const validationError = validateBotProfileChanges(changes);
        if (validationError) {
            return ctx.reply({ content: validationError, flags: MessageFlags.Ephemeral });
        }

        const botMember = await ctx.guild.members.fetchMe();
        if (changes.nickname !== undefined && !botMember.permissions.has(PermissionFlagsBits.ChangeNickname)) {
            return ctx.reply({
                content: "I need the Change Nickname permission in this server to update my nickname.",
                flags: MessageFlags.Ephemeral,
            });
        }

        try {
            await applyBotProfile(ctx.guild, prisma, changes, ctx.user.id);
        } catch (error) {
            console.error(`[BotProfile] Could not update the bot's profile in guild ${ctx.guild.id}:`, error);
            const message = error instanceof Error ? error.message : "Unknown error";
            return ctx.reply({
                content: `Could not update the bot's profile here: ${message}`,
                flags: MessageFlags.Ephemeral,
            });
        }

        return ctx.reply({
            content: subcommand === "reset"
                ? "The bot's profile has been reset in this server."
                : "The bot's profile has been updated in this server.",
            flags: MessageFlags.Ephemeral,
        });
    },
});
