/**
 * Service that offers a `start` method and forks a `Fiber` that waits until the `start` method is
 * called. Once the start method has been called, the forked `Fiber` sends the messages contained in
 * the `loggingQueue` to the chosen backend (it dynamically builds only the `Layer`'s of that chosen
 * backend). The `start` method receives the chosen backend (`loggingMode`) and the minimal log
 * level (`minLogLevel`).
 *
 * Provide this `Layer` as early as possible and call the `start` method once the program
 * configuration is available.
 *
 * Any log or trace sent during the lifespan of this Layer is guaranteed to be sent to the backend:
 * the `loggingQueue` is drained when the `Layer` is released. If the program fails before `start`
 * is called, all queued messages are drained to the console (whatever their level).
 */

import {
  Cause,
  LogLevel,
  Context,
  Effect,
  Fiber,
  Layer,
  Logger,
  References,
  Stream,
  Tracer,
  pipe,
  flow,
  Deferred,
  Option,
} from 'effect';

import { MFunction, MMatch } from '@parischap/effect-lib';

import type * as ProgConfig from '../../services/ProgConfig.js';

import * as LoggingContext from '../models/LoggingContext.js';
import * as LoggingSpan from '../models/LoggingSpan.js';
import * as LoggingSpanEvent from '../models/LoggingSpanEvent.js';
import * as LoggingInterface from './LoggingInterface.js';
import * as LoggingQueue from './LoggingQueue.js';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggingDaemon/';

/**
 * A LoggingDaemon
 *
 * @category Services
 */
export class LoggingDaemon extends Context.Service<
  LoggingDaemon,
  {
    /** Starts sending logs and traces to the backend */
    readonly start: ({
      minLogLevel,
      loggingMode,
    }: {
      readonly minLogLevel: LogLevel.LogLevel;
      readonly loggingMode: ProgConfig.LoggingMode;
    }) => Effect.Effect<void>;
  }
>()(moduleTag) {
  /** Implementation of the service */
  static readonly layer = Layer.unwrap(
    Effect.gen(function* () {
      // Used to defer starting sending the messages of the loggingQueue to the backend until the backend target has been read from the configuration file
      const loggingParams = yield* Deferred.make<{
        readonly loggingMode: ProgConfig.LoggingMode;
        readonly minLogLevel: LogLevel.LogLevel;
      }>();

      const defaultLoggingContext = new LoggingContext.LoggingContext({
        fiber: yield* Effect.fiber,
        logLevel: 'Warn',
        cause: Cause.empty,
      });

      // Fork a `Fiber` in charge of emptying the `loggingQueue` and sending its content to the chosen backend when it receives the start signal. This `Fiber` needs not outlive the `Layer`, hence `Effect.forkScoped`
      const fiberId = yield* Effect.forkScoped(
        Effect.gen(function* () {
          // Wait for the `Start` method to give start signal
          const { loggingMode, minLogLevel } = yield* Deferred.await(loggingParams);

          yield* Effect.log(`Using '${loggingMode}' mode with minimum log level '${minLogLevel}'`);

          return yield* Effect.gen(function* () {
            const { loggingMessageStream } = yield* LoggingQueue.LoggingQueue;

            const { sendSpan, sendSpanEvent } = yield* LoggingInterface.LoggingInterface;
            // Traces must always be sent if minLogLevel !== 'None', otherwise we may send a `SpanEvent` and not send its containing `Span`
            const conditionalSendSpan = minLogLevel === 'None' ? () => {} : sendSpan;

            return yield* pipe(
              loggingMessageStream,
              Stream.map(
                flow(
                  MMatch.make,
                  MMatch.when(LoggingSpan.has, conditionalSendSpan),
                  MMatch.when(LoggingSpanEvent.has, (spanEvent) => {
                    const loggingContext = Option.getOrElse(
                      LoggingSpanEvent.toLoggingContext(spanEvent),
                      () => defaultLoggingContext,
                    );
                    // Let specific LoggingInterface decide what to do if `loggingContext` is not present
                    if (LogLevel.isGreaterThanOrEqualTo(loggingContext.logLevel, minLogLevel))
                      sendSpanEvent({
                        spanEvent,
                        loggingContext,
                        usesDefaultLoggingContext: loggingContext === defaultLoggingContext,
                      });
                  }),
                  MMatch.exhaustive,
                ),
              ),
              Stream.runDrain,
            );
          }).pipe(
            // Build the backend layers dynamically depending on the `loggingMode`
            Effect.provide(LoggingInterface.Layers.get(loggingMode)),
            Effect.withSpan('Handling logging queue'),
          );
        }).pipe(Effect.withSpan('Logging and tracing daemon')),
      );

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          // End the `loggingQueue` so it will not accept new messages
          const { closeLoggingQueue } = yield* LoggingQueue.LoggingQueue;
          yield* closeLoggingQueue;

          // In case the `start` method is never called (error in the program before configuration is read), free the logging `Fiber` now and log everything to the console. If it has already been freed, this is a no op
          yield* Deferred.succeed(loggingParams, {
            loggingMode: 'ConsoleLogging' as const,
            minLogLevel: 'All',
          });
          // Wait for the daemon to finish draining the loggingQueue
          yield* Fiber.join(fiberId);
        }).pipe(Effect.withSpan('Closing and draining logging Queue')),
      );

      return Layer.succeed(LoggingDaemon, {
        start: Effect.fn(`${moduleTag}start`)(function* ({
          minLogLevel,
          loggingMode,
        }: {
          readonly minLogLevel: LogLevel.LogLevel;
          readonly loggingMode: ProgConfig.LoggingMode;
        }): Effect.fn.Return<void> {
          // Update logging and tracing parameters
          const fiber = yield* Effect.fiber;
          const { context } = fiber;
          fiber.setContext(
            pipe(
              context,
              Context.add(References.MinimumLogLevel, minLogLevel),
              MFunction.fIfTrue({
                condition: minLogLevel === 'None',
                f: flow(
                  // Traces must always be sent if minLogLevel !== 'None', otherwise we may send a `SpanEvent` and not send its containing `Span`
                  Context.add(Tracer.MinimumTraceLevel, 'None'),
                  Context.add(References.TracerEnabled, false),
                  Context.add(Logger.CurrentLoggers, new Set()),
                ),
              }),
            ),
          );

          // Free the logging Fiber
          yield* Deferred.succeed(loggingParams, { loggingMode, minLogLevel });
        }),
      });
    }),
  ).pipe(Layer.withSpan('Building LoggingDaemon Layer'));

  /** Live implementation of the service */
  static live = Layer.provide(LoggingDaemon.layer, [
    LoggingQueue.LoggingQueue.live,
    LoggingInterface.Layers.layer,
  ]);
}
