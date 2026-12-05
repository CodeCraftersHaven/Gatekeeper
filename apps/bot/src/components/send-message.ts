import { DailyType, getTaskName } from "#utils";
import { commandModule, CommandType } from "@sern/handler";
import { ContainerBuilder, MessageFlags, TextChannel } from "discord.js";

export default commandModule({
    type: CommandType.Button,
    name: 'send-message',
    async execute(button, { deps: { prisma }, params }) {
        console.log(params);
        const [action, taskType, channelId, userId] = params!.split('/') as ['created' | 'edited', DailyType, string, string];
        if (button.user.id !== userId) {
            await button.reply({ content: "You are not the owner of this task creation.", flags: MessageFlags.Ephemeral });
            return;
        }
        const channel = button.guild!.channels.cache.get(channelId) as TextChannel;
        if (!channel) {
            await button.reply({ content: "Channel not found.", flags: MessageFlags.Ephemeral });
            return;
        }
        const daily = await prisma.daily.findFirst({
            where: {
                type: taskType,
                channelId,
                dailiesGuildId: button.guild!.id,
            },
            select: {
                id: true,
                type: true,
                channelId: true,
                roleId: true,
                messageId: true,
                dailiesGuildId: true,
                enabled: true,
            }
        });
        if (!daily) {
            await button.reply({ content: "Daily task not found.", flags: MessageFlags.Ephemeral });
            return;
        }
        if (action === 'created') {
            const container = new ContainerBuilder()
                .addSectionComponents(sect => sect
                    .addTextDisplayComponents(text => text
                        .setContent(`This channel is setup to recieve ${getTaskName(taskType)} messages.\n\n-# Click the button to set this message as a sticky!`)
                    )
                    .setButtonAccessory(button => button
                        .setLabel("Stick Me")
                        .setCustomId(`set-sticky/${daily.id}`)
                    )
                )
            const msg = await channel.send({
                components: [container],
                flags: MessageFlags.IsComponentsV2
            });
            if (!daily.messageId) {
                await prisma.daily.update({
                    where: { id: daily.id },
                    data: { messageId: msg.id }
                });
            }
            await button.update({ content: `[Message](${msg.url}) sent successfully.`, components: [] });
        } else if (action === 'edited') {
            if (daily.messageId) {
                await channel.messages.fetch(daily.messageId).then(msg => {
                    msg.delete();
                    const newContainer = new ContainerBuilder()
                        .addSectionComponents(sect => sect
                            .addTextDisplayComponents(text => text
                                .setContent(`This channel is setup to recieve ${getTaskName(taskType)} messages.\n\n-# Click the button to set this message as a sticky!`)
                            )
                            .setButtonAccessory(button => button
                                .setLabel("Stick Me")
                                .setCustomId(`set-sticky/${daily.id}`)
                            )
                        );
                    channel.send({
                        components: [newContainer],
                        flags: MessageFlags.IsComponentsV2
                    }).then(newMsg => {
                        if (daily.messageId) {
                            prisma.daily.update({
                                where: { id: daily.id },
                                data: { messageId: newMsg.id }
                            });
                        }
                    });
                    button.update({ components: [], flags: MessageFlags.IsComponentsV2 });
                }).catch(() => {
                    button.update({ content: "Failed to fetch the message. Message may have been deleted or never was sent in this channel.", components: [] });
                });
            }

            const msg = await channel.send({ content: `Task type: ${taskType} (edited)` });
        }
    },
})