import { prisma, type PrismaClient } from "@gatekeeper/database";

let database: PrismaClient = prisma;

export function db(): PrismaClient {
    return database;
}

/** Swaps the database connection, e.g. for a test double. */
export function useTallyDatabase(client: PrismaClient): void {
    database = client;
}
