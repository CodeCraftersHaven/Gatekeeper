import { createHash } from "node:crypto";
import type { TallyUpdate } from "../types.js";

export const TALLY_CHANGELOG_FEED_URL = "https://developers.tally.so/api-reference/changelog/rss.xml";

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
            .replace(/\s*<br\s*\/?>\s*/g, " — ")
            .replace(/<\/?code[^>]*>/g, "`")
            .replace(/<\/p>/g, "\n")
            .replace(/<[^>]+>/g, ""),
    )
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{2,}/g, "\n")
        .trim();
}

/** Oldest first. The key changes if an entry is edited. */
export function parseTallyChangelog(xml: string): TallyUpdate[] {
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].reverse().map(([, item = ""]) => {
        const title = tag(item, "title");
        const content = tag(item, "content:encoded");
        return {
            key: createHash("sha256").update(`${title}\n${content}`).digest("hex"),
            title,
            link: tag(item, "link"),
            text: toMarkdown(content),
        };
    });
}
