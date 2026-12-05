import * as config from './config.js';
import { Gatekeeper } from '#Gatekeeper';
import { makeDependencies, Sern } from '@sern/handler';
import { logger, TaskLogger, prisma, Sticky } from '#utils';
import { Publisher } from '@sern/publisher';


await makeDependencies(({ add, swap }) => {
  add('@sern/client', new Gatekeeper());
  swap('@sern/logger', logger);
  add('prisma', prisma);
  add('publisher', deps => new Publisher(deps['@sern/modules'], deps['@sern/emitter'], deps['@sern/logger']));
  add('sticky', deps => new Sticky(deps))
  add('task-logger', new TaskLogger());
});

Sern.init(config);
