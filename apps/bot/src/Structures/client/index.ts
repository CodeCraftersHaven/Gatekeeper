import * as config from './config.js';
import { Gatekeeper } from '#Gatekeeper';
import { makeDependencies, Sern } from '@sern/handler';
import { Cooldowns, logger, TaskLogger, prisma, Sticky } from '#utils';
import { Publisher } from '@sern/publisher';

const client = new Gatekeeper();

await makeDependencies(({ add, swap }) => {
  add('@sern/client', client);
  swap('@sern/logger', logger);
  add('prisma', prisma);
  if (client.shardId === 0) {
    add('publisher', deps => new Publisher(deps['@sern/modules'], deps['@sern/emitter'], deps['@sern/logger']));
  }
  add('sticky', deps => new Sticky(deps));
  add('task-logger', new TaskLogger());
  add('cooldowns', deps => new Cooldowns(deps.prisma));
});

Sern.init(config);

await client.login();

let shuttingDown = false;
const cleanupShard = async () => {
  if (shuttingDown) return;
  shuttingDown = true;

  await prisma.$disconnect().catch(() => null);
  await client.destroy();
  process.exit(0);
};

process.on('SIGINT', cleanupShard);
process.on('SIGTERM', cleanupShard);
