import { scheduledTask } from '@sern/handler';
import { EmbedBuilder, TextChannel } from 'discord.js';
import { DailyType } from '@gatekeeper/database';
import { request } from '#utils';

export default scheduledTask({
    timezone: 'America/Chicago',
    trigger: '0 07 * * *',
    async execute(_, sdt) {
        const [c, p] = [sdt.deps['@sern/client'], sdt.deps.prisma];
        for (const guild of c.guilds.cache.values()) {
            const guildDailies = await p.dailies.findFirst({
                where: { guildId: guild.id }, select: { dailies: true }
            });
            if (!guildDailies) continue;
            const ignored = await p.ignoredDailyTypes.findMany({
                where: { type: { in: guildDailies.dailies.map(daily => daily.type) } },
                select: { type: true }
            });
            const ignoredTypes = new Set(ignored.map(daily => daily.type));
            for (const daily of guildDailies.dailies) {
                if (!daily.enabled) {
                    continue;
                }
                if (ignoredTypes.has(daily.type)) {
                    continue;
                }

                const channel = guild.channels.cache.get(daily.channelId);
                try {
                    await postDailyMessage(channel as TextChannel, daily.type, daily.roleId);
                } catch (error) {
                    console.error(`[Dailies] Failed to post ${daily.type} for guild ${guild.id}`, error);
                }
            }
        }
    }
});

const postDailyMessage = async (channel: TextChannel, type: DailyType, role: string) => {
    let embed: EmbedBuilder = new EmbedBuilder();
    let footer = '';
    let message = '';
    switch (type) {
        case 'AFFIRMATION':
            footer = 'Daily Affirmation';
            message = await request(type).then(({ affirmation }) => affirmation);
            break;
        case 'FOTD':
            footer = 'Daily Fact of the Day';
            message = await request(type).then(({ text }) => text);
            break;
        case 'QOTD':
            footer = 'Daily Quote of the Day';
            message = await request(type).then(({ quote, author }) => `${quote}\n- ${author}`);
            break;
        case 'JOTD':
            footer = 'Daily Joke of the Day';
            message = await request(type).then(({ punchline, setup }) => `${setup} \n\n${punchline}`);
            break;
        case 'MEME':
            footer = 'Daily Meme';
            const meme = await request(type);
            message = `[${meme.title}](${meme.postLink})`;
            embed.setImage(meme.imageUrl)
            embed.setAuthor({ name: meme.author, url: `https://reddit.com/u/${meme.author}`, iconURL: meme.authorAvatar })
            embed.setFields({ name: 'Subreddit', value: meme.subreddit, inline: true }, { name: 'Upvotes', value: "👍 " + meme.ups.toString(), inline: true });
            break;
        default:
            console.error(`[Dailies] Unknown daily type: ${type}`);
            message = 'Unknown type';
            footer = 'Unknown Type';
    }
    embed.setFooter({ text: footer });
    embed.setTimestamp();
    embed.setDescription(message);
    embed.setColor(0x00FF00);

    await channel.send({
        content: `<@&${role}>`,
        embeds: [embed]
    }).then(m => m.react('👍'))
};