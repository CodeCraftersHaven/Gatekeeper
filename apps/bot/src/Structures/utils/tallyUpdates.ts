import { createHash } from "node:crypto";
import type { Client } from "discord.js";
import { env } from "@gatekeeper/config";
import type { PrismaClient } from "@gatekeeper/database";

const FEED_URL = "https://developers.tally.so/api-reference/changelog/rss.xml";
const PULLS_URL = env.PULLS_URL.trim();
const CHECK_INTERVAL_MS = 60 * 60_000;

export interface TallyUpdate {
    key: string;
    title: string;
    link: string;
    text: string;
}

function decode(value: string): string {
    return value
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
}

function tag(item: string, name: string): string {
    const value = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? "";
    const cdata = value.match(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/)?.[1];
    return (cdata ?? decode(value)).trim();
}

function toMarkdown(html: string): string {
    return decode(
        html
            .replace(/<h\d[^>]*>/g, "\n**")
            .replace(/<\/h\d>/g, "**\n")
            .replace(/<li[^>]*>/g, "\n- ")
            // The feed puts an endpoint and its description on separate lines.
            .replace(/\s*<br\s*\/?>\s*/g, " — ")
            .replace(/<\/?code[^>]*>/g, "`")
            .replace(/<\/p>/g, "\n")
            .replace(/<[^>]+>/g, ""),
    )
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{2,}/g, "\n")
        .trim();
}

/** Returns the changelog entries oldest first. */
export function parseTallyChangelog(xml: string): TallyUpdate[] {
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].reverse().map(([, item = ""]) => {
        const title = tag(item, "title");
        const content = tag(item, "content:encoded");
        return {
            // Hashing the content also reports an entry that Tally edits later.
            key: createHash("sha256").update(`${title}\n${content}`).digest("hex"),
            title,
            link: tag(item, "link"),
            text: toMarkdown(content),
        };
    });
}

function message(update: TallyUpdate): string {
    const breaking = /breaking change/i.test(update.text);
    const header = `## ${breaking ? "⚠️ Breaking " : ""}Tally API update: ${update.title}\n`;
    const footer = `\n\n<${update.link}>\nType update pull requests: <${PULLS_URL}>`;
    const room = 2_000 - header.length - footer.length;
    const text = update.text.length > room ? `${update.text.slice(0, room - 1)}…` : update.text;
    return `${header}${text}${footer}`;
}

export async function checkTallyUpdates(
    client: Client,
    prisma: PrismaClient,
    userId: string,
    xml: string,
): Promise<void> {
    const updates = parseTallyChangelog(xml);
    const latest = updates.at(-1);
    if (!latest) return;

    const seen = new Set((await prisma.tallyApiUpdate.findMany({ select: { key: true } })).map(({ key }) => key));
    const send = async (content: string) => {
        await (await client.users.fetch(userId)).send({ content, allowedMentions: { parse: [] } });
    };

    // On the first run, confirm the watch instead of sending the whole history.
    if (seen.size === 0) {
        await send(`I'm now watching the Tally API changelog and will DM you about new entries. Latest: ${latest.title}\n<${latest.link}>`);
        await prisma.tallyApiUpdate.createMany({ data: updates.map(({ key }) => ({ key })), skipDuplicates: true });
        return;
    }

    for (const update of updates.filter(({ key }) => !seen.has(key))) {
        // Recorded only once delivered, so a failed DM is retried next check.
        await send(message(update));
        await prisma.tallyApiUpdate.create({ data: { key: update.key } });
    }
}

export function startTallyUpdateWatcher(client: Client, prisma: PrismaClient): void {
    const userId = env.TALLY_UPDATES_USER_ID.trim();
    if (!userId) return;

    const check = async () => {
        try {
            const response = await fetch(FEED_URL, { signal: AbortSignal.timeout(15_000) });
            if (response.ok) await checkTallyUpdates(client, prisma, userId, await response.text());
        } catch {
            // Tried again at the next interval.
        }
    };
    void check();
    setInterval(() => void check(), CHECK_INTERVAL_MS);
}
