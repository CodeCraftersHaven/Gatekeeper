import {
    ActionRowBuilder,
    AuditLogEvent,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    EmbedBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    TextInputBuilder,
    TextInputStyle,
    UserSelectMenuBuilder,
    VoiceChannel,
    type ButtonInteraction,
    type Client,
    type GuildChannel,
    type ModalSubmitInteraction,
    type UserSelectMenuInteraction,
    type VoiceState,
} from 'discord.js';
import type { PrismaClient, TemporaryVoiceRoom } from '@gatekeeper/database';

type TemporaryVoiceInteraction = ButtonInteraction | ModalSubmitInteraction | UserSelectMenuInteraction;
const managedChannelEdits = new Set<string>();

function markManagedChannelEdit(channelId: string) {
    managedChannelEdits.add(channelId);
    const timeout = setTimeout(() => managedChannelEdits.delete(channelId), 5_000);
    timeout.unref();
}

function panelComponents(room: TemporaryVoiceRoom) {
    const controlsDisabled = room.panelLocked;
    const row = (buttons: ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
    const components = [
        row([
            new ButtonBuilder().setCustomId(`tempvoice:rename:${room.channelId}`).setLabel('Name and status').setStyle(ButtonStyle.Primary).setDisabled(controlsDisabled),
            new ButtonBuilder().setCustomId(`tempvoice:limit:${room.channelId}`).setLabel('User limit').setStyle(ButtonStyle.Secondary).setDisabled(controlsDisabled),
            new ButtonBuilder().setCustomId(`tempvoice:toggle:${room.channelId}`).setLabel(room.allowAll ? 'Block everyone' : 'Allow everyone').setStyle(ButtonStyle.Secondary).setDisabled(controlsDisabled),
        ]),
        row([new ButtonBuilder().setCustomId(`tempvoice:members:${room.channelId}`).setLabel('Manage member access').setStyle(ButtonStyle.Secondary).setDisabled(controlsDisabled)]),
        row([new ButtonBuilder().setCustomId(`tempvoice:controllers:${room.channelId}`).setLabel('Manage panel controllers').setStyle(ButtonStyle.Secondary).setDisabled(controlsDisabled)]),
        row([new ButtonBuilder().setCustomId(`tempvoice:kick:${room.channelId}`).setLabel('Kick a member').setStyle(ButtonStyle.Danger).setDisabled(controlsDisabled)]),
    ];
    if (room.panelLocked) {
        components.push(row([
            new ButtonBuilder().setCustomId(`tempvoice:unlock:${room.channelId}`).setLabel('Restore owner panel access (admins only)').setStyle(ButtonStyle.Success),
        ]));
    }
    return components;
}

function panelEmbed(room: TemporaryVoiceRoom, channel: VoiceChannel) {
    const blockedUsers = room.blockedUserIds.length
        ? room.blockedUserIds.map((id) => `<@${id}>`).join(', ')
        : 'None';
    const controllers = room.controllerIds.length
        ? room.controllerIds.map((id) => `<@${id}>`).join(', ')
        : 'None';
    return new EmbedBuilder()
        .setColor(room.panelLocked ? 0xed4245 : 0x5865f2)
        .setTitle(channel.name)
        .setDescription([
            `Room owner: <@${room.ownerId}>`,
            `Room status: ${room.status || 'Not set'}`,
            `Capacity: ${channel.userLimit || 'Unlimited'}`,
            `Who can join: ${room.allowAll ? 'Everyone' : 'Only approved members'}`,
            `Panel controllers: ${controllers}`,
            `Blocked from rejoining: ${blockedUsers}`,
            room.panelLocked ? '\nAn administrator edited this channel. Owner controls are paused until an administrator restores access.' : '',
        ].join('\n'));
}

async function updatePanel(client: Client, prisma: PrismaClient, room: TemporaryVoiceRoom) {
    const channel = await client.channels.fetch(room.channelId);
    if (!(channel instanceof VoiceChannel)) return;
    if (room.panelMessageId) {
        const message = await channel.messages.fetch(room.panelMessageId);
        await message.edit({ embeds: [panelEmbed(room, channel)], components: panelComponents(room) });
        return;
    }
    const message = await channel.send({ embeds: [panelEmbed(room, channel)], components: panelComponents(room) });
    await prisma.temporaryVoiceRoom.update({ where: { channelId: room.channelId }, data: { panelMessageId: message.id } });
}

function roomChannel(interaction: TemporaryVoiceInteraction, channelId: string) {
    const channel = interaction.guild?.channels.cache.get(channelId);
    return channel instanceof VoiceChannel ? channel : null;
}

function canControl(room: TemporaryVoiceRoom, userId: string) {
    return room.ownerId === userId || room.controllerIds.includes(userId);
}

export async function configureTemporaryVoiceChannelPermissions(channel: VoiceChannel) {
    const botId = channel.client.user?.id;
    if (!botId) throw new Error('The bot user is unavailable while configuring voice channel permissions.');
    markManagedChannelEdit(channel.id);
    await channel.permissionOverwrites.edit(channel.guild.id, {
        ViewChannel: true,
        Connect: true,
    });
    await channel.permissionOverwrites.edit(botId, {
        ViewChannel: true,
        Connect: true,
        SendMessages: true,
        ReadMessageHistory: true,
        ManageChannels: true,
        MoveMembers: true,
    });
}

async function replyDenied(interaction: TemporaryVoiceInteraction, content: string) {
    return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

function userPicker(customId: string, placeholder: string) {
    return new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(
        new UserSelectMenuBuilder()
            .setCustomId(customId)
            .setPlaceholder(placeholder)
            .setMinValues(1)
            .setMaxValues(1),
    );
}

function userActionButtons(channelId: string, userId: string, actions: Array<{ action: string; label: string; style: ButtonStyle }>) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        ...actions.map(({ action, label, style }) =>
            new ButtonBuilder()
                .setCustomId(`tempvoice:member:${action}:${channelId}:${userId}`)
                .setLabel(label)
                .setStyle(style),
        ),
    );
}

function nameStatusModal(room: TemporaryVoiceRoom, channel: VoiceChannel) {
    return new ModalBuilder()
        .setCustomId(`tempvoice:name-submit:${room.channelId}`)
        .setTitle('Update room name and status')
        .addLabelComponents(
            new LabelBuilder().setLabel('Voice channel name').setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId('room-name')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true)
                    .setMaxLength(100)
                    .setValue(channel.name),
            ),
            new LabelBuilder().setLabel('Voice channel status (optional)').setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId('room-status')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(false)
                    .setMaxLength(500)
                    .setValue(room.status)
                    .setPlaceholder('What are you up to?'),
            ),
        );
}

function userLimitModal(channel: VoiceChannel) {
    return new ModalBuilder()
        .setCustomId(`tempvoice:limit-submit:${channel.id}`)
        .setTitle('Set room capacity')
        .addLabelComponents(
            new LabelBuilder().setLabel('Maximum members (0 means unlimited)').setTextInputComponent(
                new TextInputBuilder()
                    .setCustomId('room-limit')
                    .setStyle(TextInputStyle.Short)
                    .setRequired(true)
                    .setMinLength(1)
                    .setMaxLength(2)
                    .setValue(String(channel.userLimit)),
            ),
        );
}

async function setUserAccess(
    channel: VoiceChannel,
    prisma: PrismaClient,
    room: TemporaryVoiceRoom,
    userId: string,
    action: 'allow' | 'block' | 'reset',
) {
    markManagedChannelEdit(channel.id);
    if (action === 'allow') {
        await channel.permissionOverwrites.edit(userId, { Connect: true });
        return prisma.temporaryVoiceRoom.update({
            where: { channelId: room.channelId },
            data: {
                allowedUserIds: [...new Set([...room.allowedUserIds, userId])],
                blockedUserIds: room.blockedUserIds.filter((id) => id !== userId),
            },
        });
    }
    if (action === 'block') {
        await channel.permissionOverwrites.edit(userId, { Connect: false });
        return prisma.temporaryVoiceRoom.update({
            where: { channelId: room.channelId },
            data: {
                blockedUserIds: [...new Set([...room.blockedUserIds, userId])],
                allowedUserIds: room.allowedUserIds.filter((id) => id !== userId),
            },
        });
    }
    await channel.permissionOverwrites.delete(userId);
    return prisma.temporaryVoiceRoom.update({
        where: { channelId: room.channelId },
        data: {
            blockedUserIds: room.blockedUserIds.filter((id) => id !== userId),
            allowedUserIds: room.allowedUserIds.filter((id) => id !== userId),
        },
    });
}

async function setController(
    channel: VoiceChannel,
    prisma: PrismaClient,
    room: TemporaryVoiceRoom,
    userId: string,
    add: boolean,
) {
    const controllerIds = add
        ? [...new Set([...room.controllerIds, userId])]
        : room.controllerIds.filter((id) => id !== userId);
    markManagedChannelEdit(channel.id);
    if (add || room.allowedUserIds.includes(userId)) {
        await channel.permissionOverwrites.edit(userId, { Connect: true });
    } else if (room.blockedUserIds.includes(userId)) {
        await channel.permissionOverwrites.edit(userId, { Connect: false });
    } else {
        await channel.permissionOverwrites.delete(userId);
    }
    return prisma.temporaryVoiceRoom.update({
        where: { channelId: room.channelId },
        data: { controllerIds },
    });
}

async function performInteraction(interaction: TemporaryVoiceInteraction, prisma: PrismaClient) {
    const parts = interaction.customId.split(':');
    const channelId = parts[1] === 'member' ? parts[3] : parts.at(-1);
    if (!channelId || !interaction.guild) return;
    const room = await prisma.temporaryVoiceRoom.findUnique({ where: { channelId } });
    if (!room) return replyDenied(interaction, 'This temporary room is no longer active.');

    const isUnlock = interaction.customId.startsWith('tempvoice:unlock:');
    if (isUnlock) {
        if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return replyDenied(interaction, 'Only a server administrator can restore panel access.');
        }
        const restored = await prisma.temporaryVoiceRoom.update({
            where: { channelId },
            data: { panelLocked: false },
        });
        await updatePanel(interaction.client, prisma, restored);
        return interaction.reply({ content: 'Room owner panel access has been restored.', flags: MessageFlags.Ephemeral });
    }

    if (!canControl(room, interaction.user.id)) {
        return replyDenied(interaction, 'Only the room owner or an approved panel controller can use these controls.');
    }
    if (room.panelLocked) {
        return replyDenied(interaction, 'An administrator edited this room. Ask an administrator to restore panel access.');
    }
    const channel = roomChannel(interaction, channelId);
    if (!channel) return replyDenied(interaction, 'The voice room no longer exists.');

    if (interaction.isButton()) {
        if (parts[1] === 'rename') return interaction.showModal(nameStatusModal(room, channel));
        if (parts[1] === 'limit') return interaction.showModal(userLimitModal(channel));
        if (parts[1] === 'toggle') {
            const allowAll = !room.allowAll;
            markManagedChannelEdit(channelId);
            await channel.permissionOverwrites.edit(interaction.guildId!, { Connect: allowAll });
            const updated = await prisma.temporaryVoiceRoom.update({ where: { channelId }, data: { allowAll } });
            await updatePanel(interaction.client, prisma, updated);
            return interaction.reply({
                content: allowAll ? 'Everyone may now join the room unless specifically blocked.' : 'Only the owner, controllers, and approved members may join.',
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'members') {
            return interaction.reply({
                content: 'Choose a member to allow, block, or reset their room access.',
                components: [userPicker(`tempvoice:member-select:${channelId}`, 'Select a server member')],
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'controllers') {
            if (room.ownerId !== interaction.user.id) return replyDenied(interaction, 'Only the room owner can change panel controllers.');
            return interaction.reply({
                content: 'Choose a member to grant or remove panel control.',
                components: [userPicker(`tempvoice:controller-select:${channelId}`, 'Select a server member')],
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'kick') {
            return interaction.reply({
                content: 'Choose a member currently in this room to disconnect.',
                components: [userPicker(`tempvoice:kick-select:${channelId}`, 'Select a member to kick')],
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'member' && parts[2]) {
            const action = parts[2];
            const targetId = parts[4];
            if (!targetId) return replyDenied(interaction, 'Choose a valid member.');
            if (action === 'allow' || action === 'block' || action === 'reset') {
                const updated = await setUserAccess(channel, prisma, room, targetId, action);
                await updatePanel(interaction.client, prisma, updated);
                const result = action === 'allow' ? 'can join' : action === 'block' ? 'cannot join' : 'has no special access rule';
                return interaction.reply({ content: `<@${targetId}> ${result}.`, flags: MessageFlags.Ephemeral });
            }
            if (action === 'controller-add' || action === 'controller-remove') {
                if (room.ownerId !== interaction.user.id) return replyDenied(interaction, 'Only the room owner can change panel controllers.');
                const updated = await setController(channel, prisma, room, targetId, action === 'controller-add');
                await updatePanel(interaction.client, prisma, updated);
                return interaction.reply({ content: action === 'controller-add' ? `<@${targetId}> can now control this panel.` : `<@${targetId}> can no longer control this panel.`, flags: MessageFlags.Ephemeral });
            }
            if (action === 'kick') {
                if (targetId === room.ownerId || targetId === interaction.client.user.id) {
                    return replyDenied(interaction, 'That member cannot be kicked from this room.');
                }
                const member = await interaction.guild.members.fetch(targetId).catch(() => null);
                if (!member || member.voice.channelId !== channelId) {
                    return replyDenied(interaction, 'That member is no longer in this room.');
                }
                await member.voice.setChannel(null, `Removed from temporary room by ${interaction.user.id}`);
                if (room.ownerId === interaction.user.id) {
                    return interaction.reply({
                        content: `<@${targetId}> was disconnected. You can also block them from rejoining.`,
                        components: [userActionButtons(channelId, targetId, [{ action: 'block-after-kick', label: 'Block from rejoining', style: ButtonStyle.Danger }])],
                        flags: MessageFlags.Ephemeral,
                    });
                }
                return interaction.reply({ content: `<@${targetId}> was disconnected.`, flags: MessageFlags.Ephemeral });
            }
            if (action === 'block-after-kick') {
                if (room.ownerId !== interaction.user.id) return replyDenied(interaction, 'Only the room owner can block a kicked member from rejoining.');
                const updated = await setUserAccess(channel, prisma, room, targetId, 'block');
                await updatePanel(interaction.client, prisma, updated);
                return interaction.update({ content: `<@${targetId}> was blocked from rejoining.`, components: [] });
            }
        }
    }

    if (interaction.isUserSelectMenu()) {
        const targetId = interaction.values[0];
        if (!targetId || targetId === room.ownerId) return replyDenied(interaction, 'Choose a different member.');
        if (parts[1] === 'member-select') {
            return interaction.reply({
                content: `Choose how <@${targetId}> can access this room.`,
                components: [userActionButtons(channelId, targetId, [
                    { action: 'allow', label: 'Allow', style: ButtonStyle.Success },
                    { action: 'block', label: 'Block', style: ButtonStyle.Danger },
                    { action: 'reset', label: 'Reset rule', style: ButtonStyle.Secondary },
                ])],
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'controller-select') {
            if (room.ownerId !== interaction.user.id) return replyDenied(interaction, 'Only the room owner can change panel controllers.');
            return interaction.reply({
                content: `Choose whether <@${targetId}> should control the room panel.`,
                components: [userActionButtons(channelId, targetId, [
                    { action: 'controller-add', label: 'Grant control', style: ButtonStyle.Success },
                    { action: 'controller-remove', label: 'Remove control', style: ButtonStyle.Danger },
                ])],
                flags: MessageFlags.Ephemeral,
            });
        }
        if (parts[1] === 'kick-select') {
            if (targetId === interaction.client.user.id) return replyDenied(interaction, 'The bot cannot be kicked from the room.');
            const member = await interaction.guild.members.fetch(targetId).catch(() => null);
            if (!member || member.voice.channelId !== channelId) return replyDenied(interaction, 'Choose a member currently in this room.');
            await member.voice.setChannel(null, `Removed from temporary room by ${interaction.user.id}`);
            if (room.ownerId === interaction.user.id) {
                return interaction.reply({
                    content: `<@${targetId}> was disconnected. You can also block them from rejoining.`,
                    components: [userActionButtons(channelId, targetId, [{ action: 'block-after-kick', label: 'Block from rejoining', style: ButtonStyle.Danger }])],
                    flags: MessageFlags.Ephemeral,
                });
            }
            return interaction.reply({ content: `<@${targetId}> was disconnected.`, flags: MessageFlags.Ephemeral });
        }
    }

    if (interaction.isModalSubmit()) {
        if (parts[1] === 'name-submit') {
            const name = interaction.fields.getTextInputValue('room-name').trim();
            const status = interaction.fields.getTextInputValue('room-status').trim();
            if (!name || name.length > 100 || status.length > 500) {
                return replyDenied(interaction, 'Enter a channel name (1–100 characters) and status (up to 500 characters).');
            }
            markManagedChannelEdit(channelId);
            await channel.setName(name);
            await interaction.client.rest.put(`/channels/${channelId}/voice-status`, { body: { status } });
            const updated = await prisma.temporaryVoiceRoom.update({ where: { channelId }, data: { status } });
            await updatePanel(interaction.client, prisma, updated);
            return interaction.reply({ content: 'Room name and status updated.', flags: MessageFlags.Ephemeral });
        }
        if (parts[1] === 'limit-submit') {
            const limit = Number(interaction.fields.getTextInputValue('room-limit'));
            if (!Number.isInteger(limit) || limit < 0 || limit > 99) {
                return replyDenied(interaction, 'Enter a whole number between 0 and 99. Use 0 for unlimited.');
            }
            markManagedChannelEdit(channelId);
            await channel.setUserLimit(limit);
            const updated = await prisma.temporaryVoiceRoom.findUniqueOrThrow({ where: { channelId } });
            await updatePanel(interaction.client, prisma, updated);
            return interaction.reply({ content: limit ? `Room capacity set to ${limit}.` : 'Room capacity is now unlimited.', flags: MessageFlags.Ephemeral });
        }
    }
}

export async function handleTemporaryVoiceInteraction(interaction: TemporaryVoiceInteraction, prisma: PrismaClient) {
    if (!interaction.customId.startsWith('tempvoice:')) return false;
    try {
        await performInteraction(interaction, prisma);
    } catch (error) {
        console.error('Temporary voice panel action failed:', error);
        const response = { content: 'That room action failed. Please try again or contact a server administrator.', flags: MessageFlags.Ephemeral as const };
        if (interaction.replied || interaction.deferred) await interaction.followUp(response);
        else await interaction.reply(response);
    }
    return true;
}

export async function handleTemporaryVoiceStateUpdate(oldState: VoiceState, newState: VoiceState, prisma: PrismaClient) {
    if (!newState.guild || newState.channelId === oldState.channelId) return;
    const settings = await prisma.temporaryVoiceSettings.findUnique({ where: { guildId: newState.guild.id } });
    if (!settings?.enabled || settings.triggerChannelId !== newState.channelId || !newState.member) return;

    const category = settings.categoryId
        ? newState.guild.channels.cache.get(settings.categoryId)
        : null;
    if (settings.categoryId && category?.type !== ChannelType.GuildCategory) {
        console.error(`Temporary voice category ${settings.categoryId} is missing in guild ${newState.guild.id}.`);
        return;
    }
    const botId = newState.client.user?.id;
    if (!botId) throw new Error('The bot user is unavailable while creating a temporary voice room.');
    const everyone = newState.guild.roles.everyone;
    const room = await newState.guild.channels.create({
        name: `${newState.member.displayName}'s room`.slice(0, 100),
        type: ChannelType.GuildVoice,
        ...(category ? { parent: category.id } : {}),
        userLimit: settings.defaultUserLimit,
        permissionOverwrites: [
            { id: everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
            {
                id: botId,
                allow: [
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.Connect,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.MoveMembers,
                ],
            },
            { id: newState.member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
        ],
    });

    try {
        const savedRoom = await prisma.temporaryVoiceRoom.create({
            data: {
                channelId: room.id,
                guildId: newState.guild.id,
                ownerId: newState.member.id,
                members: { create: { userId: newState.member.id } },
            },
        });
        const message = await room.send({
            embeds: [panelEmbed(savedRoom, room)],
            components: panelComponents(savedRoom),
        });
        const roomWithPanel = await prisma.temporaryVoiceRoom.update({
            where: { channelId: room.id },
            data: { panelMessageId: message.id },
        });
        await updatePanel(newState.client, prisma, roomWithPanel);
        if (newState.member.voice.channelId === settings.triggerChannelId) {
            await newState.member.voice.setChannel(room, 'Created a temporary voice room');
        } else if (room.members.size === 0) {
            await room.delete('Room creator left before the room was ready');
            await prisma.temporaryVoiceRoom.deleteMany({ where: { channelId: room.id } });
        }
    } catch (error) {
        await prisma.temporaryVoiceRoom.deleteMany({ where: { channelId: room.id } });
        await room.delete('Failed to finish creating temporary voice room').catch((cleanupError) => {
            console.error(`Failed to clean up temporary voice channel ${room.id}:`, cleanupError);
        });
        throw error;
    }
}

export async function removeTemporaryVoiceRoom(channel: GuildChannel, prisma: PrismaClient) {
    await prisma.temporaryVoiceRoom.deleteMany({ where: { channelId: channel.id } });
}

export async function maintainTemporaryVoiceRoomMembership(oldState: VoiceState, newState: VoiceState, prisma: PrismaClient) {
    if (oldState.channelId && oldState.channelId !== newState.channelId) {
        const room = await prisma.temporaryVoiceRoom.findUnique({ where: { channelId: oldState.channelId } });
        if (room && !oldState.member?.user.bot) {
            await prisma.temporaryVoiceRoomMember.deleteMany({
                where: { channelId: room.channelId, userId: oldState.id },
            });
            const remainingMembers = [...(oldState.channel?.members.values() ?? [])]
                .filter((member) => member.id !== oldState.id && !member.user.bot);
            if (!remainingMembers.length && oldState.channel) {
                await oldState.channel.delete('Temporary voice room has no human members');
                await prisma.temporaryVoiceRoom.deleteMany({ where: { channelId: room.channelId } });
            } else if (oldState.channel && room.ownerId === oldState.id) {
                const remainingIds = remainingMembers.map((member) => member.id);
                await prisma.temporaryVoiceRoomMember.createMany({
                    data: remainingMembers.map((member) => ({ channelId: room.channelId, userId: member.id })),
                    skipDuplicates: true,
                });
                const oldestMember = await prisma.temporaryVoiceRoomMember.findFirst({
                    where: { channelId: room.channelId, userId: { in: remainingIds } },
                    orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
                });
                const nextOwner = remainingMembers.find((member) => member.id === oldestMember?.userId) ?? remainingMembers[0];
                markManagedChannelEdit(oldState.channel.id);
                await oldState.channel.permissionOverwrites.edit(nextOwner.id, {
                    ViewChannel: true,
                    Connect: true,
                });
                if (
                    !room.controllerIds.includes(oldState.id) &&
                    !room.allowedUserIds.includes(oldState.id) &&
                    !room.blockedUserIds.includes(oldState.id)
                ) {
                    await oldState.channel.permissionOverwrites.delete(oldState.id);
                }
                const updatedRoom = await prisma.temporaryVoiceRoom.update({
                    where: { channelId: room.channelId },
                    data: { ownerId: nextOwner.id },
                });
                await updatePanel(oldState.client, prisma, updatedRoom);
            }
        }
    }

    if (newState.channelId && newState.channelId !== oldState.channelId && !newState.member?.user.bot) {
        const room = await prisma.temporaryVoiceRoom.findUnique({ where: { channelId: newState.channelId } });
        if (room) {
            await prisma.temporaryVoiceRoomMember.upsert({
                where: { channelId_userId: { channelId: room.channelId, userId: newState.id } },
                update: {},
                create: { channelId: room.channelId, userId: newState.id },
            });
        }
    }
}

export async function handleTemporaryVoiceChannelUpdate(channel: GuildChannel, client: Client, prisma: PrismaClient) {
    if (managedChannelEdits.has(channel.id) || !(channel instanceof VoiceChannel)) return;
    const room = await prisma.temporaryVoiceRoom.findUnique({ where: { channelId: channel.id } });
    if (!room || room.panelLocked || !channel.guild.members.me) return;
    try {
        const auditLogs = await channel.guild.fetchAuditLogs({ type: AuditLogEvent.ChannelUpdate, limit: 5 });
        const entry = auditLogs.entries.find((candidate) =>
            candidate.targetId === channel.id && Date.now() - candidate.createdTimestamp < 30_000,
        );
        if (!entry?.executorId || entry.executorId === client.user?.id) return;
        const actor = await channel.guild.members.fetch(entry.executorId);
        if (!actor.permissions.has(PermissionFlagsBits.Administrator)) return;
        const locked = await prisma.temporaryVoiceRoom.update({
            where: { channelId: room.channelId },
            data: { panelLocked: true },
        });
        await updatePanel(client, prisma, locked);
    } catch (error) {
        console.error(`Failed to check temporary room admin edits for ${channel.id}:`, error);
    }
}
