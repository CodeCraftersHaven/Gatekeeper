import type { CoreDependencies } from '@sern/handler';
import { Cooldowns, TaskLogger, Sparky, PrismaClient, Sticky } from '#utils';
import { Gatekeeper } from '#Gatekeeper';
import { Publisher } from '@sern/publisher';

declare global {
  interface Dependencies extends CoreDependencies {
    '@sern/client': Gatekeeper;
    '@sern/logger': Sparky;
    'prisma': PrismaClient;
    'publisher': Publisher;
    'sticky': Sticky;
    'task-logger': TaskLogger;
    'cooldowns': Cooldowns;
  }
}

export { };
