import process, { getActiveResourcesInfo } from 'node:process';

import { NodeRuntime } from '@effect/platform-node';
import { Array, Cause, Console, Effect, Exit, HashSet, pipe, Runtime } from 'effect';
import { Url } from 'effect/http';

import * as ExitError from './internal/errors/ExitError.js';
import * as LoggerAndTracer from './internal/Logging/services/LoggerAndTracer.js';
import * as CompiledSchemas from './internal/services/CompiledSchemas.js';
import * as Db from './internal/services/Db.js';
import * as DbMigration from './internal/services/DbMigration.js';
import * as ProgConfig from './internal/services/ProgConfig.js';

// Log uncaught exceptions. Note that, with a listener, Node.js no longer exits on an uncaught exception
process.on('uncaughtException', (error, origin) => {
  console.error(`${origin}: ${error.message}`);
});

// stdin, stdout and stderr are not leaks
const stdioResources = HashSet.make('TTYWrap', 'PipeWrap');

// Custom teardown to log unhandled errors and check the eventloop is empty
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isFailure(exit)) console.error(Cause.pretty(exit.cause));

  const activeResources = pipe(
    getActiveResourcesInfo(),
    Array.filter((name) => !HashSet.has(stdioResources, name)),
  );
  if (activeResources.length > 0)
    console.error(`Resources still active at teardown: ${Array.join(activeResources, ', ')}`);

  Runtime.defaultTeardown(exit, onExit);
};

// Simulate a program
const program = Effect.gen(function* () {
  yield* Console.log('Start');
  yield* Console.log('End');
});

const runnable = Effect.gen(function* () {
  const entryUrl = yield* pipe(
    import.meta.url,
    Url.fromString,
    Effect.fromResult,
    Effect.catchTag('IllegalArgumentError', (e) =>
      ExitError.make({
        originalError: e,
        message: `Error while creating URL from '${import.meta.url}'`,
      }),
    ),
  );

  return yield* pipe(
    program,
    // Creates a Tracer.Span that englobes the whole program
    Effect.withSpan('Main'),
    Effect.provide([Db.live, DbMigration.live]),
    Effect.provide([ProgConfig.live, CompiledSchemas.live(entryUrl)]),
    Effect.provide(LoggerAndTracer.Type.live),
  );
});

/*const runnable
  Effect.provide(ProgConfig.live),*/

NodeRuntime.runMain(runnable, { teardown });
Effect.withSpan;
