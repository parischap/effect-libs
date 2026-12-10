/**
 * Module that provides a `Tracer` that is similar to the `DevToolsClient` `Tracer` which it uses
 * but:
 *
 * - The current `Fiber` is added as extra attribute.
 * - The provided `DevToolsClient` implementation sends messages to the `loggingQueue` instead of to
 *   the `DevsToolServer`.
 *
 * The provided `Layer` installs that new `ToQueueTracer`.
 *
 * Cannot use logs or spans because the service is not available yet. Any service used by this
 * service is not be able to use logs or spans.
 */

import { Context, Effect, Fiber, Layer, Tracer } from 'effect';
import { DevToolsClient } from 'effect/devtools';

import * as LoggingSpan from '../models/LoggingSpan.js';
import * as LoggingQueue from './LoggingQueue.js';

/**
 * Service Layer
 *
 * @category Layers
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { addToLoggingQueueUnsafe } = yield* LoggingQueue.LoggingQueue;

    const devToolsTracer = yield* DevToolsClient.makeTracer.pipe(
      Effect.provideService(DevToolsClient.DevToolsClient, {
        sendUnsafe: addToLoggingQueueUnsafe,
      }),
    );

    return Layer.succeedContext(
      Context.make(
        Tracer.Tracer,
        Tracer.make({
          span: (options) => {
            const span = devToolsTracer.span(options);
            const fiber = Fiber.getCurrent();
            if (fiber !== undefined) span.attribute(LoggingSpan.fiberKey, fiber);

            return span;
          },
          context: devToolsTracer.context,
        }),
      ),
    );
  }),
);

/**
 * Service live Layer
 *
 * @category Layers
 */
export const live = Layer.provide(layer, LoggingQueue.LoggingQueue.live);
