import type { Gatekeeper } from '#Gatekeeper';
import { env } from '@gatekeeper/config';
import { ShardingManager, Shard } from 'discord.js';
import { fileURLToPath } from 'node:url';
import { logger } from '../utils/adapters/logger.js';

const token = env.DISCORD_TOKEN;
if (!token) {
    logger.error('[ShardingManager] Missing DISCORD_TOKEN in environment.');
    process.exit(1);
}

const isTs = import.meta.url.endsWith('.ts');
const botFile = fileURLToPath(
    new URL(isTs ? './index.ts' : './index.js', import.meta.url)
);

const manager = new ShardingManager(botFile, {
    totalShards: 'auto', // Temporary shard test; restore 'auto' after testing.
    shardList: 'auto',
    mode: 'process',
    respawn: true,
    token,
    execArgv: process.execArgv,
});

let initialSpawnComplete = false;

manager.on('shardCreate', (shard: Shard) => {
    logger.info(`[Manager] Launched Shard #${shard.id}`);

    shard.on('ready', () => {
        logger.info(`[Shard #${shard.id}] Ready (Idle until cluster boot completes).`);

        if (initialSpawnComplete) {
            void shard.eval(async (c) => {
                const gk = c as Gatekeeper;
                gk.clusterReady = true;
                await gk.updatePresence?.();
            });
        }
    });

    shard.on('disconnect', () => {
        logger.warn(`[Shard #${shard.id}] Disconnected from Gateway.`);
    });

    shard.on('reconnecting', () => {
        logger.warn(`[Shard #${shard.id}] Reconnecting to Gateway...`);
    });

    shard.on('death', proc => {
        const exitCode = 'exitCode' in proc ? proc.exitCode : 'unknown';
        logger.error(`[Shard #${shard.id}] Process died (exit code: ${exitCode}). Respawning...`);
    });

    shard.on('error', error => {
        logger.error(`[Shard #${shard.id}] Encountered error: ${error}`);
    });
});

let isShuttingDown = false;
async function shutdown(signal: string) {
    if (isShuttingDown) return;
    isShuttingDown = true;

    logger.warn(`\n[Manager] Received ${signal}. Gracefully shutting down all shards...`);
    for (const [id, shard] of manager.shards) {
        try {
            shard.kill();
            logger.info(`[Manager] Terminated Shard #${id}`);
        } catch (err) {
            logger.error(`[Manager] Error killing Shard #${id}: ${err}`);
        }
    }
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await manager.spawn({ timeout: 60_000 });
initialSpawnComplete = true;

await manager.broadcastEval(async (c) => {
    const gk = c as Gatekeeper;
    gk.clusterReady = true;
    await gk.updatePresence?.();
});
logger.info(`[Manager] All ${manager.totalShards} shard(s) spawned successfully.`);
