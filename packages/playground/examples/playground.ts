import process, { getActiveResourcesInfo } from 'node:process';

import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import { pipe } from 'effect';
import * as Array from 'effect/Array';
import * as Cause from 'effect/Cause';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import * as HashSet from 'effect/HashSet';
import { Url } from 'effect/http';
import * as Runtime from 'effect/Runtime';

import * as InternalLoggingHub from './internal/logging/services/LoggingHub.js';
import * as InternalCompiledSchemas from './internal/services/CompiledSchemas.js';
import * as InternalProgConfig from './internal/services/ProgConfig.js';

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
  const entryUrl = yield* pipe(import.meta.url, Url.fromString, Effect.fromResult);

  return yield* pipe(
    program,
    // Creates a Tracer.Span that englobes the whole program
    Effect.withSpan('Main'),
    //Effect.provide([Db.live, DbMigration.live]),
    Effect.provide([InternalProgConfig.ProgConfig.live, InternalCompiledSchemas.live(entryUrl)]),
    Effect.provide(InternalLoggingHub.live),
  );
});

NodeRuntime.runMain(runnable, { teardown });

import { Schema } from 'effect';
import { Brand } from 'effect';

// the existing branded type
type UserId = string & Brand.Brand<'UserId'>;

const UserId = Brand.nominal<UserId>();

// Define a schema for the branded type
const UserIdSchema = Schema.revealCodec(Schema.String.pipe(Schema.fromBrand('UserId', UserId)));

const UserId: Schema.Codec<number & Brand.Brand<'UserId'>, string> = Schema.FiniteFromString.pipe(
  Schema.brand('UserId'),
);
