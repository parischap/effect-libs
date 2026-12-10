/**
 * Module that defines a tracer `Logger` (i.e. a `Logger` that records the logs as events on the
 * current `Tracer.Span`) that is similar to the `Logger.tracerLogger` which it uses but adds the
 * `Fiber`, the `logLevel` and the `Cause` as extra attributes.
 *
 * The provided `Layer` installs that tracer `Logger` and removs the default `Logger`.
 *
 * Cannot use logs because the service is not available yet. Any service used by this service is not
 * able to use logs.
 */

import { Context, Layer, Logger, References } from 'effect';

import * as LoggingContext from '../models/LoggingContext.js';
import * as LoggingSpanEvent from '../models/LoggingSpanEvent.js';

/**
 * Service live Layer
 *
 * @category Layers
 */

export const live = Logger.layer([
  Logger.make((options) => {
    const { fiber, logLevel, cause } = options;
    const { context } = fiber;
    const currentLogAnnotations = References.CurrentLogAnnotations;

    fiber.setContext(
      Context.add(context, currentLogAnnotations, {
        ...Context.get(context, currentLogAnnotations),
        [LoggingSpanEvent.loggingContextKey]: new LoggingContext.LoggingContext({
          fiber,
          logLevel,
          cause,
        }),
      }),
    );
    Logger.tracerLogger.log(options);
    fiber.setContext(context);
  }),
]).pipe(Layer.withSpan('Building TracerLogger Layer'));
