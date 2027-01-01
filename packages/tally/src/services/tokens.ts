import { randomUUID } from "node:crypto";

interface Expiring {
    userId: string;
    expiresAt: number;
}

/** Short-lived, single-use values held in memory and tied to one user. */
function tokenStore<T>(ttlMs: number) {
    const pending = new Map<string, Expiring & { value: T }>();
    return {
        add(userId: string, value: T): string {
            const now = Date.now();
            for (const [token, entry] of pending) {
                if (entry.expiresAt <= now) pending.delete(token);
            }
            const token = randomUUID();
            pending.set(token, { userId, value, expiresAt: now + ttlMs });
            return token;
        },
        take(token: string, userId: string): T | null {
            const entry = pending.get(token);
            if (!entry || entry.userId !== userId) return null;
            pending.delete(token);
            return entry.expiresAt > Date.now() ? entry.value : null;
        },
    };
}

const confirmations = tokenStore<() => Promise<string>>(5 * 60_000);

export function createTallyConfirmation(userId: string, run: () => Promise<string>): string {
    return confirmations.add(userId, run);
}

export function consumeTallyConfirmation(token: string, userId: string): (() => Promise<string>) | null {
    return confirmations.take(token, userId);
}

export interface TallyFormSetup {
    guildId: string;
    formId: string;
    channelId: string | null;
}

const formSetups = tokenStore<TallyFormSetup>(10 * 60_000);

export function createPendingFormSetup(userId: string, setup: TallyFormSetup): string {
    return formSetups.add(userId, setup);
}

export function consumePendingFormSetup(token: string, userId: string, guildId: string): TallyFormSetup | null {
    const setup = formSetups.take(token, userId);
    return setup?.guildId === guildId ? setup : null;
}
