import { strict as assert } from "node:assert";
import { after, test } from "node:test";
import Fastify from "fastify";
import levelingRoutes from "./leveling.ts";

const originalFetch = globalThis.fetch;
const roles = [
    { id: "100", name: "@everyone", position: 0, managed: false, permissions: "0" },
    { id: "200", name: "Bot", position: 10, managed: true, permissions: String(1 << 28) },
    { id: "300", name: "Bronze", position: 2, managed: false, permissions: "8" },
    { id: "400", name: "Above bot", position: 11, managed: false, permissions: "0" },
    { id: "199", name: "Same position higher", position: 10, managed: false, permissions: "0" },
    { id: "201", name: "Same position lower", position: 10, managed: false, permissions: "0" },
    { id: "500", name: "Managed", position: 1, managed: true, permissions: "0" },
];
const created = [];
const deleted = [];
let newRolePosition = 1;

globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/v10/users/@me/guilds") {
        const denied = init.headers?.Authorization === "Bearer denied-token";
        return Response.json([{ id: "100", permissions: denied ? "0" : "8" }]);
    }
    if (url.pathname === "/api/v10/guilds/100/roles" && init.method === "POST") {
        const body = JSON.parse(init.body);
        created.push(body);
        const role = { id: String(600 + created.length), name: body.name, position: newRolePosition, managed: false, permissions: body.permissions };
        roles.push(role);
        return Response.json(role);
    }
    if (url.pathname === "/api/v10/guilds/100/roles" && !init.method) return Response.json(roles);
    if (url.pathname.startsWith("/api/v10/guilds/100/members/")) return Response.json({ roles: ["200"] });
    if (url.pathname.startsWith("/api/v10/guilds/100/roles/") && init.method === "DELETE") {
        deleted.push(url.pathname.split("/").at(-1));
        return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${url} ${init.method ?? "GET"}`);
};
after(() => { globalThis.fetch = originalFetch; });

test("administrators can view and manage rank intervals and roles safely", async () => {
    let interval = 10;
    let failSave = false;
    const ranks = new Map([[1, "300"]]);
    const prisma = {
        levelSettings: {
            findUnique: async () => ({ levelsPerRank: interval }),
            upsert: async ({ update }) => { interval = update.levelsPerRank ?? interval; },
        },
        levelRank: {
            findMany: async () => [...ranks].map(([rank, roleId]) => ({ rank, roleId })).sort((a, b) => a.rank - b.rank),
            findUnique: async ({ where }) => {
                const found = [...ranks].find(([, roleId]) => roleId === where.gID_roleId.roleId);
                return found ? { rank: found[0], roleId: found[1] } : null;
            },
            upsert: async ({ where, create }) => {
                if (failSave) throw new Error("database unavailable");
                ranks.set(where.gID_rank.rank, create.roleId);
            },
            deleteMany: async ({ where }) => ({ count: ranks.delete(where.rank) ? 1 : 0 }),
        },
    };
    const app = Fastify();
    app.decorate("authenticate", async (request) => {
        request.user = { accessToken: request.headers["x-denied"] ? "denied-token" : "admin-token" };
    });
    app.decorate("prisma", prisma);
    await app.register(levelingRoutes);
    const url = "/100/leveling-ranks";
    try {
        const initial = await app.inject({ method: "GET", url });
        assert.equal(initial.statusCode, 200);
        assert.equal(initial.json().levelsPerRank, 10);
        assert.deepEqual(initial.json().ranks, [{ rank: 1, roleId: "300" }]);
        const available = initial.json().roles;
        assert.equal(available.find(role => role.id === "300").manageable, true);
        assert.equal(available.find(role => role.id === "400").manageable, false);
        assert.equal(available.find(role => role.id === "199").manageable, false);
        assert.equal(available.find(role => role.id === "201").manageable, true);
        assert.equal(available.some(role => role.id === "500" || role.id === "100"), false);

        assert.equal((await app.inject({ method: "GET", url, headers: { "x-denied": "1" } })).statusCode, 403);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/interval`, payload: { levelsPerRank: 0 } })).statusCode, 400);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/interval`, payload: { levelsPerRank: 5 } })).statusCode, 200);
        assert.equal(interval, 5);

        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { roleId: "400" } })).statusCode, 400);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { roleId: "500" } })).statusCode, 400);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { roleId: "300" } })).statusCode, 409);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/251`, payload: { name: "Silver" } })).statusCode, 400);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { name: "   " } })).statusCode, 400);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { name: "Silver" }, headers: { "x-denied": "1" } })).statusCode, 403);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/2`, payload: { roleId: "201" } })).statusCode, 200);
        assert.equal(ranks.get(2), "201");

        roles[1].permissions = "0";
        assert.equal((await app.inject({ method: "GET", url })).json().canManage, false);
        assert.equal((await app.inject({ method: "PUT", url: `${url}/3`, payload: { name: "Gold" } })).statusCode, 400);
        assert.equal(created.length, 0);
        roles[1].permissions = String(1 << 28);

        assert.equal((await app.inject({ method: "PUT", url: `${url}/3`, payload: { name: " Gold " } })).statusCode, 200);
        assert.deepEqual(created[0], { name: "Gold", permissions: "0" });
        assert.equal(ranks.get(3), "601");
        assert.equal((await app.inject({ method: "DELETE", url: `${url}/3` })).json().deleted, true);
        assert.deepEqual(deleted, []);

        failSave = true;
        assert.equal((await app.inject({ method: "PUT", url: `${url}/4`, payload: { name: "Cleanup" } })).statusCode, 502);
        assert.deepEqual(deleted, ["602"]);
        failSave = false;
        newRolePosition = 11;
        assert.equal((await app.inject({ method: "PUT", url: `${url}/4`, payload: { name: "Too high" } })).statusCode, 400);
        assert.deepEqual(deleted, ["602", "603"]);
        assert.equal(ranks.has(4), false);
    } finally {
        await app.close();
    }
});
