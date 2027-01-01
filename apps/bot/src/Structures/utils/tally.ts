import {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    SectionBuilder,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
    type Client,
    type Guild,
} from "discord.js";
import {
    createPendingFormSetup,
    createTallyConfirmation,
    getTallyFormProOffer,
    getTallyKeyProPlan,
    getTallyRoute,
    saveTallySetupMessage,
    startTallyUpdateWatcher,
    startTallyWorker,
    type TallyDelivery,
    type TallyFormSetup,
    type TallyPage,
} from "@gatekeeper/tally-api";

const ACCENT = 0x5865f2;

function clip(value: string, limit: number): string {
    return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function isUnknownMessage(error: unknown): boolean {
    return typeof error === "object" && error !== null && "code" in error && error.code === 10008;
}

function button(customId: string, label: string, style: ButtonStyle) {
    return new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style);
}

function row(...buttons: ButtonBuilder[]) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
}

function text(content: string) {
    return new TextDisplayBuilder().setContent(content);
}

export function buildTallyPaginator(page: TallyPage) {
    const container = new ContainerBuilder()
        .setAccentColor(ACCENT)
        .addTextDisplayComponents(text(
            `## ${clip(page.formName, 100)}\nForm: \`${clip(page.formId, 100)}\` • Submission: \`${clip(page.submissionId, 100)}\`${page.isPartial ? "\n⏳ **Unfinished** — this response hasn't been submitted yet." : ""}`,
        ));

    if (page.pairs.length === 0) {
        container.addTextDisplayComponents(text("No question and answer fields were included."));
    }
    for (const pair of page.pairs) {
        container.addTextDisplayComponents(text(
            `### ${clip(pair.question, 500)}\n${clip(pair.answer || "_No answer provided_", 1_000)}`,
        ));
    }
    container.addTextDisplayComponents(
        text(`-# Page ${page.page + 1} of ${page.totalPages} • ${page.totalAnswers} answers`),
    );

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [container, row(
            button(`tally/${page.id}/previous`, "Previous", ButtonStyle.Secondary).setDisabled(page.page === 0),
            button(`tally/${page.id}/next`, "Next", ButtonStyle.Primary).setDisabled(page.page >= page.totalPages - 1),
        )],
        allowedMentions: { parse: [] },
    };
}

export function buildTallyReport(report: string) {
    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [new ContainerBuilder().setAccentColor(ACCENT).addTextDisplayComponents(text(clip(report, 3_900)))],
        allowedMentions: { parse: [] },
    };
}

export async function publishTallySetupPanel(client: Client, routeId: string, channelId: string): Promise<void> {
    const route = await getTallyRoute(routeId);
    if (!route) throw new Error(`Tally form route ${routeId} no longer exists`);

    const channel = await client.channels.fetch(channelId);
    if (!channel || !channel.isTextBased() || !("send" in channel)) {
        throw new Error(`Tally setup destination ${channelId} is not a sendable text channel`);
    }

    const section = new SectionBuilder()
        .addTextDisplayComponents(text(
            `## ${clip(route.tallyFormName || "Tally form submissions", 100)}\nForm: \`${clip(route.tallyFormId, 100)}\`\nUse the button to check Tally for new completed submissions.`,
        ))
        .setButtonAccessory(button(`tally-refresh/${route.id}`, "Refresh submissions", ButtonStyle.Primary));
    const payload = {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [new ContainerBuilder().setAccentColor(ACCENT).addSectionComponents(section)],
        allowedMentions: { parse: [] },
    };

    if (route.setupChannelId === channelId && route.setupMessageId && "messages" in channel) {
        let existingMessage;
        try {
            existingMessage = await channel.messages.fetch(route.setupMessageId);
        } catch (error) {
            if (!isUnknownMessage(error)) throw error;
        }

        if (existingMessage) {
            await existingMessage.edit(payload);
            return;
        }
    }

    const message = await channel.send(payload);
    await saveTallySetupMessage(route.id, channelId, message.id);
}

/** Throws unless the bot can post in the channel. */
export function tallyChannelCheck(guild: Guild) {
    return async (channelId: string): Promise<void> => {
        const channel = await guild.channels.fetch(channelId);
        if (!channel || !channel.isTextBased() || !("send" in channel) || !("permissionsFor" in channel)) {
            throw new Error("Choose a sendable text channel in this server.");
        }
        const botMember = await guild.members.fetchMe();
        if (!channel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) {
            throw new Error("I need permission to view and send messages in the destination channel.");
        }
    };
}

export function tallyDelivery(client: Client): TallyDelivery {
    return {
        guildIds: () => [...client.guilds.cache.keys()],
        async send({ channelId, messageId, page }) {
            const channel = await client.channels.fetch(channelId);
            if (!channel || !channel.isTextBased() || !("send" in channel)) {
                throw new Error(`Tally destination ${channelId} is not a sendable text channel`);
            }

            const content = buildTallyPaginator(page);
            if (messageId) {
                try {
                    await channel.messages.edit(messageId, content);
                    return messageId;
                } catch (error) {
                    if (!isUnknownMessage(error)) throw error;
                    // A deleted unfinished response stays deleted.
                    if (page.isPartial) return messageId;
                }
            }
            return (await channel.send(content)).id;
        },
    };
}

export function startTallyServices(client: Client): void {
    // Every shard posts to its own servers; polling and changelog DMs run once.
    const primary = !client.shard || client.shard.ids[0] === 0;
    startTallyWorker(tallyDelivery(client), { pollForms: primary });
    if (!primary) return;
    startTallyUpdateWatcher(async (userId, content) => {
        await (await client.users.fetch(userId)).send({ content, allowedMentions: { parse: [] } });
    });
}

export function buildTallyConfirmation(userId: string, run: () => Promise<string>) {
    const token = createTallyConfirmation(userId, run);
    return row(
        button(`tally-confirm/${token}/yes`, "Confirm", ButtonStyle.Danger),
        button(`tally-confirm/${token}/no`, "Cancel", ButtonStyle.Secondary),
    );
}

export function buildTallyApprovalButtons(requestId: string) {
    return row(
        button(`tally-approval/${requestId}/approve`, "Approve", ButtonStyle.Success),
        button(`tally-approval/${requestId}/deny`, "Deny", ButtonStyle.Secondary),
    );
}

function proButtons(kind: "key" | "form", id: string) {
    return row(
        button(`tally-pro/${kind}/${id}/yes`, "Use Pro features", ButtonStyle.Success),
        button(`tally-pro/${kind}/${id}/no`, "No thanks", ButtonStyle.Secondary),
    );
}

export async function tallyKeyProPrompt(apiKey: string, credentialId: string) {
    const plan = await getTallyKeyProPlan(apiKey);
    if (!plan) return null;
    return {
        text: `This key is on Tally ${plan}. Use Pro features with it (unfinished responses, insights, workspaces and team tools)? You'll also be asked for each form.`,
        components: [proButtons("key", credentialId)],
    };
}

export async function tallyFormProPrompt(
    apiKey: string,
    route: { id: string; tallyFormId: string; credentialId: string | null },
) {
    const offer = await getTallyFormProOffer(apiKey, route);
    if (!offer) return null;
    if (offer.keyProOff) {
        return {
            text: `This key is on Tally ${offer.plan}, but Pro features are off for it. Turn them on with \`/tally-key pro\`, then run \`/tally set-form\` again.`,
            components: [],
        };
    }
    const partialsHint = offer.partialsOn
        ? ""
        : " Also turn on **Partial submissions** in this form's Tally settings, or there will be no unfinished responses to show.";
    return {
        text: `Use Tally ${offer.plan} features for this form? Unfinished responses will post here, marked as unfinished.${partialsHint}`,
        components: [proButtons("form", route.id)],
    };
}

export function buildTallyApiKeyModal(
    customId: string,
    title: string,
    placeholder = "One-time only; not saved, logged, or echoed back",
    withNickname = false,
): ModalBuilder {
    const modal = new ModalBuilder()
        .setCustomId(customId)
        .setTitle(title)
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Tally API key")
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId("api-key")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(512)
                        .setPlaceholder(placeholder),
                ),
        );
    if (withNickname) {
        modal.addLabelComponents(
            new LabelBuilder()
                .setLabel("Key nickname")
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId("nickname")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMaxLength(40),
                ),
        );
    }
    return modal;
}

export function buildOneTimeFormSetupModal(userId: string, setup: TallyFormSetup): ModalBuilder {
    return buildTallyApiKeyModal(
        `tally-set-form-key/${createPendingFormSetup(userId, setup)}`,
        "One-time Tally API key",
    );
}
