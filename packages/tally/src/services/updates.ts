import { env } from "@gatekeeper/config";
import { parseTallyChangelog, TALLY_CHANGELOG_FEED_URL } from "../helpers/changelog.js";
import type { TallyUpdate } from "../types.js";
import { db } from "./db.js";

const CHECK_INTERVAL_MS = 60 * 60_000;

function message(update: TallyUpdate): string {
    const breaking = /breaking change/i.test(update.text);
    const header = `## ${breaking ? "⚠️ Breaking " : ""}Tally API update: ${update.title}\n`;
    const footer = `\n\n<${update.link}>\nType update pull requests: <${env.PULLS_URL.trim()}>`;
    const room = 2_000 - header.length - footer.length;
    const text = update.text.length > room ? `${update.text.slice(0, room - 1)}…` : update.text;
    return `${header}${text}${footer}`;
}

export async function checkTallyUpdates(xml: string, notify: (content: string) => Promise<void>): Promise<void> {
    const updates = parseTallyChangelog(xml);
    const latest = updates.at(-1);
    if (!latest) return;

    const seen = new Set((await db().tallyApiUpdate.findMany({ select: { key: true } })).map(({ key }) => key));

    if (seen.size === 0) {
        await notify(`I'm now watching the Tally API changelog and will DM you about new entries. Latest: ${latest.title}\n<${latest.link}>`);
        await db().tallyApiUpdate.createMany({ data: updates.map(({ key }) => ({ key })), skipDuplicates: true });
        return;
    }

    for (const update of updates.filter(({ key }) => !seen.has(key))) {
        await notify(message(update));
        await db().tallyApiUpdate.create({ data: { key: update.key } });
    }
}

/** Checks the changelog hourly for `TALLY_UPDATES_USER_ID`; does nothing when it is unset. */
export function startTallyUpdateWatcher(notify: (userId: string, content: string) => Promise<void>): void {
    const userId = env.TALLY_UPDATES_USER_ID.trim();
    if (!userId) return;

    const check = async () => {
        try {
            const response = await fetch(TALLY_CHANGELOG_FEED_URL, { signal: AbortSignal.timeout(15_000) });
            if (response.ok) await checkTallyUpdates(await response.text(), (content) => notify(userId, content));
        } catch {
            // Tried again at the next interval.
        }
    };
    void check();
    setInterval(() => void check(), CHECK_INTERVAL_MS);
}
