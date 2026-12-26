import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    MessageFlags,
    SeparatorSpacingSize,
    TextDisplayBuilder,
} from "discord.js";
import type { PrismaClient } from "#utils";
import { getProvider } from "./index.js";

export async function buildLiveStatusPayload(
    prisma: PrismaClient,
    guildId: string
) {
    const accounts = await prisma.streamAccount.findMany({
        where: { gID: guildId },
        orderBy: [{ isLive: "desc" }, { platform: "asc" }, { handle: "asc" }],
    });

    const live = accounts.filter((a) => a.isLive);
    const offline = accounts.filter((a) => !a.isLive);

    const lines: string[] = [];

    if (live.length > 0) {
        lines.push(`### 🔴 Currently Live (${live.length})`);
        for (const acc of live) {
            const label = getProvider(acc.platform)?.label ?? acc.platform;
            lines.push(`• <@${acc.userId}> — **${label}**: \`${acc.handle}\``);
        }
    } else {
        lines.push("### ⚫ No one is live right now");
        lines.push("-# Check back later or press Refresh for the latest status.");
    }

    if (offline.length > 0) {
        lines.push("");
        lines.push(`-# Tracking ${offline.length} offline creator channel(s).`);
    }

    const container = new ContainerBuilder()
        .setAccentColor(live.length > 0 ? 0xed4245 : 0x5865f2)
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(
                [
                    "## 📺 Server Live Status",
                    `-# Last updated <t:${Math.floor(Date.now() / 1000)}:R>`,
                ].join("\n")
            )
        )
        .addSeparatorComponents((sep) =>
            sep.setDivider(true).setSpacing(SeparatorSpacingSize.Small)
        )
        .addTextDisplayComponents(
            new TextDisplayBuilder().setContent(lines.join("\n"))
        );

    const controls = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId("lr/refresh")
            .setLabel("Refresh Status")
            .setEmoji("🔄")
            .setStyle(ButtonStyle.Secondary)
    );

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [container, controls],
        allowedMentions: {
            parse: [],
            repliedUser: false,
        },
    };
}
