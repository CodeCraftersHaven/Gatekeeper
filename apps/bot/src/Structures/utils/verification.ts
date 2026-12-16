import { channelUpdater, type PrismaClient } from '#utils';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import {
    ActionRowBuilder,
    BaseGuildTextChannel,
    ButtonBuilder,
    ButtonStyle,
    ComponentType,
    EmbedBuilder,
    GuildMember,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    PermissionFlagsBits,
    TextChannel,
    TextInputBuilder,
    TextInputStyle,
    type ButtonInteraction,
    type Message,
    type ModalSubmitInteraction,
} from 'discord.js';

type VerificationInteraction = ButtonInteraction | ModalSubmitInteraction;
type VerificationMode = 'reaction' | 'button' | 'password';

export function verificationPanelComponents(mode: VerificationMode, existingComponents: Message['components'] = [], buttonLabel = 'Verify with password') {
    const preservedComponents = existingComponents
        .filter(row => row.type !== ComponentType.ActionRow || !row.components.some(component => 'customId' in component && component.customId?.startsWith('verification:')))
        .map(row => row.toJSON());
    if (mode === 'reaction') return preservedComponents;
    if (preservedComponents.length >= 5) throw new Error('This message already has the maximum number of component rows.');
    const button = new ButtonBuilder()
        .setCustomId(mode === 'password' ? 'verification:password' : 'verification:accept')
        .setLabel(mode === 'password' ? buttonLabel : 'Verify')
        .setStyle(ButtonStyle.Success);
    return [...preservedComponents, new ActionRowBuilder<ButtonBuilder>().addComponents(button)];
}

function passwordModal(messageId: string) {
    return new ModalBuilder()
        .setCustomId(`verification:password-submit:${messageId}`)
        .setTitle('Server verification')
        .addLabelComponents(new LabelBuilder().setLabel('Server verification password').setTextInputComponent(
            new TextInputBuilder()
                .setCustomId('verification-password')
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(100)
                .setPlaceholder('Enter the password provided by the server staff')
        ));
}

function derivePasswordKey(password: string, salt: string) {
    return new Promise<Buffer>((resolve, reject) => {
        scryptCallback(password, salt, 64, (error, key) => error ? reject(error) : resolve(key as Buffer));
    });
}

export async function hashVerificationPassword(password: string) {
    const salt = randomBytes(16).toString('hex');
    const key = await derivePasswordKey(password, salt);
    return `scrypt$${salt}$${key.toString('hex')}`;
}

export function verificationPasswordChangeModal() {
    return new ModalBuilder().setCustomId('verification-password-change-submit').setTitle('Change verification password').addLabelComponents(
        new LabelBuilder().setLabel('New password (optional)').setDescription('Leave blank to keep the current password.').setTextInputComponent(
            new TextInputBuilder().setCustomId('verification-password-new').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(100).setPlaceholder('Enter a new server password')
        ),
        new LabelBuilder().setLabel('Button label (optional)').setDescription('Leave blank to keep the current label.').setTextInputComponent(
            new TextInputBuilder().setCustomId('verification-button-label').setStyle(TextInputStyle.Short).setRequired(false).setMaxLength(80).setPlaceholder('Verify with password')
        )
    );
}

export async function handleVerificationPasswordChange(interaction: ModalSubmitInteraction, prisma: PrismaClient) {
    if (interaction.customId !== 'verification-password-change-submit') return false;
    if (!interaction.inGuild() || !interaction.guild || !interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
        await interaction.reply({ content: 'Administrator permission in a server is required to change this password.', flags: MessageFlags.Ephemeral });
        return true;
    }
    const settings = await prisma.guild.findUnique({ where: { gID: interaction.guildId } });
    if (settings?.verificationMode !== 'password') {
        await interaction.reply({ content: 'Set verification mode to Password in the setup panel before changing its password.', flags: MessageFlags.Ephemeral });
        return true;
    }
    const password = interaction.fields.getTextInputValue('verification-password-new').trim();
    const enteredLabel = interaction.fields.getTextInputValue('verification-button-label').trim();
    if (!password && !enteredLabel) {
        await interaction.reply({ content: 'Enter a new password or button label to update.', flags: MessageFlags.Ephemeral });
        return true;
    }
    if (enteredLabel.length > 80) {
        await interaction.reply({ content: 'Button label must be 80 characters or fewer.', flags: MessageFlags.Ephemeral });
        return true;
    }
    const buttonLabel = enteredLabel || settings.verificationButtonLabel || 'Verify with password';
    await prisma.guild.update({
        where: { gID: interaction.guildId },
        data: {
            ...(password ? { verificationPasswordHash: await hashVerificationPassword(password) } : {}),
            ...(enteredLabel ? { verificationButtonLabel: buttonLabel } : {}),
        },
    });
    if (enteredLabel) {
        const panel = await prisma.systemSetupPanel.findUnique({ where: { gID_system: { gID: interaction.guildId, system: 'verification' } } });
        if (panel?.messageId) {
            const channel = await interaction.guild.channels.fetch(panel.channelId);
            if (channel instanceof BaseGuildTextChannel) {
                const message = await channel.messages.fetch(panel.messageId);
                if (message.author.id === interaction.client.user.id) {
                    await message.edit({ components: verificationPanelComponents('password', message.components, buttonLabel) });
                }
            }
        }
    }
    await interaction.reply({
        content: password
            ? 'Verification password changed. Share the new password with members through your rules or another private method.'
            : 'Verification button label changed.',
        flags: MessageFlags.Ephemeral,
    });
    return true;
}

export async function verifyVerificationPassword(password: string, storedHash: string) {
    const [algorithm, salt, expectedHex] = storedHash.split('$');
    if (algorithm !== 'scrypt' || !salt || !/^[0-9a-f]{128}$/i.test(expectedHex ?? '')) return false;
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = await derivePasswordKey(password, salt);
    return timingSafeEqual(actual, expected);
}

async function grantVerification(member: GuildMember, prisma: PrismaClient) {
    const settings = await prisma.guild.findUnique({ where: { gID: member.guild.id } });
    if (!settings?.verifiedRole || !settings.nonVerifiedRoleId) throw new Error('Verification roles are not configured.');
    const verifiedRole = await member.guild.roles.fetch(settings.verifiedRole).catch(() => null);
    if (!verifiedRole) throw new Error('The configured verified role no longer exists.');
    await member.roles.add(verifiedRole);
    if (settings.nonVerifiedRoleId) {
        const pendingRole = await member.guild.roles.fetch(settings.nonVerifiedRoleId).catch(() => null);
        if (pendingRole) await member.roles.remove(pendingRole);
    }
    const Verification = await prisma.member.findFirst({
        where: { memberId: member.id }
    });
    if (Verification) {
        const channel = (await member.guild?.channels.fetch(settings.modC)) as TextChannel;
        const msg = await channel.messages.fetch(Verification.messageId);
        await msg
            .edit({
                components: [],
                embeds: [
                    EmbedBuilder.from(msg.embeds[0])
                        .setFields([
                            {
                                name: 'Verification: ',
                                value: `✅ - ${member} successfully verified!`
                            }
                        ])
                        .setFooter(null)
                ]
            })
        await prisma.member.delete({ where: { id: Verification.id } });
        const serverStats = await prisma.serverStats.findUnique({ where: { gID: member.guild.id } });
        if (serverStats) await channelUpdater(member.guild);
    }
}

export async function handleVerificationInteraction(interaction: VerificationInteraction, prisma: PrismaClient) {
    const isPasswordButton = interaction.isButton() && interaction.customId === 'verification:password';
    const isAcceptButton = interaction.isButton() && interaction.customId === 'verification:accept';
    const isPasswordSubmit = interaction.isModalSubmit() && interaction.customId.startsWith('verification:password-submit:');
    if (!isPasswordButton && !isAcceptButton && !isPasswordSubmit) return false;
    if (!interaction.inGuild() || !interaction.guild) {
        await interaction.reply({ content: 'Verification is only available in a server.', flags: MessageFlags.Ephemeral });
        return true;
    }

    const submittedMessageId = isPasswordSubmit
        ? interaction.customId.split(':').at(-1)
        : interaction.isButton() ? interaction.message.id : undefined;
    if (!submittedMessageId) {
        await interaction.reply({ content: 'This verification panel is no longer active.', flags: MessageFlags.Ephemeral });
        return true;
    }
    const [settings, panel] = await Promise.all([
        prisma.guild.findUnique({ where: { gID: interaction.guildId } }),
        prisma.systemSetupPanel.findUnique({ where: { gID_system: { gID: interaction.guildId, system: 'verification' } } }),
    ]);
    const mode = (settings?.verificationMode ?? 'reaction') as VerificationMode;
    if (!panel?.messageId || panel.messageId !== submittedMessageId) {
        await interaction.reply({ content: 'This verification panel is no longer active.', flags: MessageFlags.Ephemeral });
        return true;
    }
    if ((isAcceptButton && mode !== 'button') || ((isPasswordButton || isPasswordSubmit) && mode !== 'password')) {
        await interaction.reply({ content: 'This verification method is no longer active.', flags: MessageFlags.Ephemeral });
        return true;
    }
    if (isPasswordButton) {
        await interaction.showModal(passwordModal(interaction.message.id));
        return true;
    }

    if (isPasswordSubmit) {
        const enteredPassword = interaction.fields.getTextInputValue('verification-password').trim();
        const passwordHash = settings?.verificationPasswordHash ?? '';
        if (!passwordHash) {
            await interaction.reply({ content: 'The server has not configured a verification password yet. Please contact an administrator.', flags: MessageFlags.Ephemeral });
            return true;
        }
        if (!await verifyVerificationPassword(enteredPassword, passwordHash)) {
            await interaction.reply({ content: 'That verification password is incorrect.', flags: MessageFlags.Ephemeral });
            return true;
        }
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
        const member = await interaction.guild.members.fetch(interaction.user.id);
        if (member.user.bot) {
            await interaction.editReply('Bots cannot use member verification.');
            return true;
        }
        await grantVerification(member, prisma);
        await interaction.editReply('You are verified and now have access to the server.');
    } catch (error) {
        const message = error instanceof Error ? error.message : 'Verification failed. Please contact an administrator.';
        await interaction.editReply(message);
    }
    return true;
}