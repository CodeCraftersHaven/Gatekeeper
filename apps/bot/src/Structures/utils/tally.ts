import {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelSelectMenuBuilder,
    ChannelType,
    ContainerBuilder,
    FileBuilder,
    FileUploadBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    SectionBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    TextDisplayBuilder,
    TextInputBuilder,
    TextInputStyle,
    UserSelectMenuBuilder,
    type ButtonInteraction,
    type ChatInputCommandInteraction,
    type Client,
    type Guild,
    type Interaction,
    type MessageComponentInteraction,
    type ModalMessageModalSubmitInteraction,
    type ModalSubmitInteraction,
} from "discord.js";
import {
    getTallyRoute,
    openTallyPanel,
    peekTallyPanel,
    saveTallySetupMessage,
    startTallyUpdateWatcher,
    startTallyWorker,
    useTallyPanel,
    type TallyDelivery,
    type TallyPage,
    type TallyPanelCaller,
    type TallyPanelInput,
    type TallyPanelView,
} from "@gatekeeper/tally-api";
import { isOwner } from "./premium.js";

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

export function buildTallyApprovalButtons(requestId: string) {
    return row(
        button(`tally-approval/${requestId}/approve`, "Approve", ButtonStyle.Success),
        button(`tally-approval/${requestId}/deny`, "Deny", ButtonStyle.Secondary),
    );
}

export function buildTallyPostApprovalButtons(requestId: string) {
    return row(
        button(`tally-post-approval/${requestId}/approve`, "Approve", ButtonStyle.Success),
        button(`tally-post-approval/${requestId}/deny`, "Deny", ButtonStyle.Secondary),
    );
}

export function buildTallyApiKeyModal(
    customId: string,
    title: string,
    placeholder = "One-time only; not saved, logged, or echoed back",
    required = true,
): ModalBuilder {
    return new ModalBuilder()
        .setCustomId(customId)
        .setTitle(title)
        .addLabelComponents(
            new LabelBuilder()
                .setLabel("Tally API key")
                .setTextInputComponent(
                    new TextInputBuilder()
                        .setCustomId("api-key")
                        .setStyle(TextInputStyle.Short)
                        .setRequired(required)
                        .setMaxLength(512)
                        .setPlaceholder(placeholder),
                ),
        );
}

// ---- The `/tally` panel ----

export const TALLY_PANEL_UNAVAILABLE = "This panel expired or that control is out of date. Run `/tally` again.";
const PANEL_FAILED = "Something went wrong. Run `/tally` again.";
const PICK_PAGE = 25;

type PanelStep = Extract<TallyPanelView, { step: unknown }>["step"];
type PanelOpener = ChatInputCommandInteraction<"cached"> | ModalSubmitInteraction<"cached">;

export function tallyPanelCaller(
    interaction: PanelOpener | MessageComponentInteraction<"cached">,
): TallyPanelCaller {    const { client, guild, member } = interaction;
    return {
        guildId: guild.id,
        actor: {
            userId: interaction.user.id,
            roleIds: [...member.roles.cache.keys()],
            isAdmin: interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild),
            isBotOwner: isOwner(interaction.user.id),
        },
        host: {
            assertChannel: tallyChannelCheck(guild),
            publishPanel: (routeId, channelId) => publishTallySetupPanel(client, routeId, channelId),
            async findMessage(channelId, messageId) {
                try {
                    const channel = await guild.channels.fetch(channelId);
                    if (!channel?.isTextBased()) return null;
                    return (await channel.messages.fetch({ message: messageId, force: true })).url;
                } catch {
                    return null;
                }
            },
            async postResponse(channelId, page) {
                const messageId = await tallyDelivery(client).send({ channelId, messageId: null, page });
                const url = `https://discord.com/channels/${guild.id}/${channelId}/${messageId}`;
                return { messageId, url };
            },
            async requestPostApproval(channelId, request) {
                const channel = await guild.channels.fetch(channelId);
                if (!channel?.isTextBased()) throw new Error("I couldn't post the approval request.");
                const approver = request.approverId ? `<@${request.approverId}> ` : "An admin: ";
                return (await channel.send({
                    content: `${approver}<@${request.requesterId}> wants to post response \`${request.submissionId}\` of **${clip(request.formName, 100)}** here. This request expires in 10 minutes.`,
                    components: [buildTallyPostApprovalButtons(request.requestId)],
                    allowedMentions: { users: request.approverId ? [request.approverId] : [], parse: [] },
                })).id;
            },
            async canViewChannel(channelId) {
                const channel = await guild.channels.fetch(channelId).catch(() => null);
                return channel?.permissionsFor(member).has(PermissionFlagsBits.ViewChannel) ?? false;
            },
        },
    };
}

function selectOption(option: { label: string; value: string; description?: string }) {
    const builder = new StringSelectMenuOptionBuilder()
        .setLabel(clip(option.label || "Untitled", 100))
        .setValue(option.value);
    if (option.description) builder.setDescription(clip(option.description.replace(/\s+/g, " "), 100));
    return builder;
}

function selectRow<T extends StringSelectMenuBuilder | ChannelSelectMenuBuilder | UserSelectMenuBuilder>(menu: T) {
    return new ActionRowBuilder<T>().addComponents(menu);
}

function addStep(container: ContainerBuilder, step: PanelStep, id: (control: string) => string, guild: Guild) {
    if (step.type === "done") {
        container.addTextDisplayComponents(text(clip(step.text, 3_900)));
        if (step.file) container.addFileComponents(new FileBuilder().setURL(`attachment://${step.file.name}`));
        return;
    }
    if (step.type === "responses") {
        container.addTextDisplayComponents(text(clip(step.text, 3_900)));
        for (let start = 0; start < step.responses.length; start += 5) {
            container.addActionRowComponents(row(...step.responses.slice(start, start + 5).map((response) =>
                response.url
                    ? new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(response.id).setURL(response.url)
                    : button(id(`send/${response.id}`), response.id, ButtonStyle.Primary))));
        }
        return;
    }
    container.addTextDisplayComponents(text(`### ${clip(step.title, 1_000)}`));

    if (step.type === "pick") {
        const pages = Math.ceil(step.options.length / PICK_PAGE);
        const options = step.options.slice(step.page * PICK_PAGE, (step.page + 1) * PICK_PAGE);
        container.addActionRowComponents(selectRow(
            new StringSelectMenuBuilder()
                .setCustomId(id("pick"))
                .setPlaceholder(pages > 1 ? `Page ${step.page + 1} of ${pages}` : "Choose one")
                .addOptions(options.map(selectOption)),
        ));
        if (pages > 1) {
            container.addActionRowComponents(row(
                button(id("page/-1"), "Previous", ButtonStyle.Secondary).setDisabled(step.page === 0),
                button(id("page/1"), "Next", ButtonStyle.Secondary).setDisabled(step.page >= pages - 1),
            ));
        }
    } else if (step.type === "channel") {
        if (step.channelIds) {
            const channels = step.channelIds
                .flatMap((channelId) => guild.channels.cache.get(channelId) ?? [])
                .slice(0, PICK_PAGE);
            if (channels.length) {
                container.addActionRowComponents(selectRow(
                    new StringSelectMenuBuilder()
                        .setCustomId(id("channel"))
                        .setPlaceholder("Choose a channel")
                        .addOptions(channels.map((channel) => selectOption({ label: `#${channel.name}`, value: channel.id }))),
                ));
            } else {
                container.addTextDisplayComponents(text("The channels you were allowed to use no longer exist. Ask an admin to update `/setup`."));
            }
        } else {
            container.addActionRowComponents(selectRow(
                new ChannelSelectMenuBuilder()
                    .setCustomId(id("channel"))
                    .setPlaceholder("Choose a channel")
                    .setChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement),
            ));
        }
        if (step.skip) container.addActionRowComponents(row(button(id("skip"), step.skip, ButtonStyle.Secondary)));
    } else if (step.type === "user") {
        container.addActionRowComponents(selectRow(
            new UserSelectMenuBuilder().setCustomId(id("user")).setPlaceholder("Choose a member"),
        ));
    } else if (step.type === "form") {
        container.addActionRowComponents(row(button(id("open"), "Enter details", ButtonStyle.Primary)));
    } else {
        container.addActionRowComponents(row(
            button(id("yes"), step.yes, step.danger ? ButtonStyle.Danger : ButtonStyle.Success),
            button(id("no"), step.no, ButtonStyle.Secondary),
        ));
    }
}

export function renderTallyPanel(view: TallyPanelView, guild: Guild) {
    const id = (control: string) => `tally-panel/${view.token}/${view.seq}/${control}`;
    const container = new ContainerBuilder().setAccentColor(ACCENT);
    const files: AttachmentBuilder[] = [];

    if ("categories" in view) {
        container.addTextDisplayComponents(text(view.keyless
            ? "## Tally\n-# Opened without typing an API key: only viewing and searching responses you have access to."
            : `## Tally\nPlan: **${view.plan}**\n-# Your API key is held in memory for 15 minutes. It is not saved unless you choose to save it, and it can never be viewed.`,
        ));
        for (const category of view.categories) {
            container
                .addTextDisplayComponents(text(`**${category.name}**\n- ${category.description}`))
                .addActionRowComponents(selectRow(
                    new StringSelectMenuBuilder()
                        .setCustomId(id(`action/${category.id}`))
                        .setPlaceholder("Choose an action")
                        .addOptions(category.options.map(selectOption)),
                ));
        }
    } else {
        const { step } = view;
        addStep(container, step, id, guild);
        container.addActionRowComponents(row(
            button(id("home"), step.type === "done" || step.type === "responses" ? "Back to menu" : "Back", ButtonStyle.Secondary),
        ));
        if (step.type === "done" && step.file) {
            files.push(new AttachmentBuilder(Buffer.from(step.file.content), { name: step.file.name }));
        }
    }

    return {
        flags: MessageFlags.IsComponentsV2 as const,
        components: [container],
        files,
        attachments: [],
        allowedMentions: { parse: [] },
    };
}

/** Checks the key and replies with a new panel that only the caller can see. */
export async function openTallyPanelReply(interaction: PanelOpener, apiKey: string): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const { id, username, avatar } = interaction.user;
    try {
        const view = await openTallyPanel({
            ...tallyPanelCaller(interaction),
            apiKey,
            profile: { id, username, avatar },
        });
        await interaction.editReply("error" in view ? view.error : renderTallyPanel(view, interaction.guild));
    } catch {
        await interaction.editReply(PANEL_FAILED);
    }
}

/** Applies a control or modal on a panel and redraws it. */
export async function updateTallyPanel(
    interaction: MessageComponentInteraction<"cached"> | ModalMessageModalSubmitInteraction<"cached">,
    params: string | undefined,
    input: TallyPanelInput,
): Promise<void> {
    const [token = "", seq] = params?.split("/") ?? [];
    await interaction.deferUpdate();
    try {
        const view = await useTallyPanel(token, Number(seq), input, tallyPanelCaller(interaction));
        if (!view) {
            await interaction.followUp({ content: TALLY_PANEL_UNAVAILABLE, flags: MessageFlags.Ephemeral });
            return;
        }
        await interaction.editReply(renderTallyPanel(view, interaction.guild));
    } catch {
        await interaction.followUp({ content: PANEL_FAILED, flags: MessageFlags.Ephemeral });
    }
}

function findFormStep(interaction: Interaction<"cached">, params: string | undefined) {
    const [token = "", seq] = params?.split("/") ?? [];
    const step = peekTallyPanel(token, Number(seq), interaction.user.id, interaction.guildId);
    return step?.type === "form" ? step : null;
}

/** The "Enter details" button: a modal has to be the first response. */
export async function showTallyPanelModal(interaction: ButtonInteraction<"cached">, params: string | undefined): Promise<void> {
    const step = findFormStep(interaction, params);
    if (!step) {
        await interaction.reply({ content: TALLY_PANEL_UNAVAILABLE, flags: MessageFlags.Ephemeral });
        return;
    }
    const [token, seq] = params!.split("/");
    const modal = new ModalBuilder().setCustomId(`tally-panel/${token}/${seq}/form`).setTitle(clip(step.title, 45));
    for (const field of step.fields) {
        const label = new LabelBuilder().setLabel(clip(field.label, 45));
        if (field.file) {
            label.setFileUploadComponent(new FileUploadBuilder().setCustomId(field.id).setRequired(field.required ?? false));
        } else {
            const input = new TextInputBuilder()
                .setCustomId(field.id)
                .setStyle(field.paragraph ? TextInputStyle.Paragraph : TextInputStyle.Short)
                .setRequired(field.required ?? false);
            if (field.value) input.setValue(clip(field.value, 4_000));
            label.setTextInputComponent(input);
        }
        modal.addLabelComponents(label);
    }
    await interaction.showModal(modal);
}

/** The values typed into a panel modal, or null if the panel moved on. */
export function readTallyPanelModal(interaction: ModalSubmitInteraction<"cached">, params: string | undefined) {
    const step = findFormStep(interaction, params);
    if (!step) return null;
    return Object.fromEntries(step.fields.map((field) => [
        field.id,
        field.file
            ? interaction.fields.getUploadedFiles(field.id)?.first()?.url ?? ""
            : interaction.fields.getTextInputValue(field.id),
    ]));
}
