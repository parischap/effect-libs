/**
 * Service that buffers logs and traces until its `start` method is called. It then sends them to
 * the chosen backend (allows starting logging and tracing before the configuration file is read).
 * The start method allows choosing the backend (`loggingMode`) and the minimal log level
 * (`minLogLevel`). If the program fails before `start` is called, everything that has been buffered
 * is logged to the console at level `All` when the Layer is released.
 *
 * Available `loggingMode`'s:
 *
 * - `ConsoleLogging`: logs and traces are printed to the console.
 * - `TxtLogging`: logs and traces are written to a txt file (reverts to the console if the file
 *   cannot be opened).
 * - `JsonLogging`: logs and traces are written to a JSON file (reverts to the console if the file
 *   cannot be opened).
 * - `DevTools`: logs and traces are sent to the vscode DevTools extension.
 *
 * For the first three, trace starts are logged as `${traceName}/Start` and trace ends as
 * `${traceName}/End`.
 *
 * Logs: each log above `minLogLevel` is recorded as an event of the active span. Logs below are
 * discarded (before `start` is called: they are queued but discarded before being sent to the
 * backend - after they are not even queued). Do not use span events for anything else than logs:
 * they would gnerate warnings.
 *
 * Traces: log levels do not apply to trace spans. As soon as `minLogLevel` is not `None`, all spans
 * are sent, because an event must never be sent without the span that contains it. Hence, with
 * `ConsoleLogging`, `TxtLogging` or `JsonLogging`, the start and end of every span is written at
 * level `Debug` whatever `minLogLevel`.
 *
 * Set `minLogLevel` to `None` to disable logging and tracing completely
 */

import {
  Cause,
  LogLevel,
  Context,
  Effect,
  Fiber,
  Layer,
  Logger,
  Queue,
  References,
  Stream,
  Tracer,
  pipe,
  flow,
  Deferred,
  Option,
} from 'effect';
import { DevToolsClient } from 'effect/devtools';

import { MFunction, MMatch } from '@parischap/effect-lib';

import type * as ProgConfig from '../../services/ProgConfig.js';

import * as LoggingContext from '../models/LoggingContext.js';
import * as LoggingSpan from '../models/LoggingSpan.js';
import * as LoggingSpanEvent from '../models/LoggingSpanEvent.js';
import * as LoggingMessageSender from './LoggingMessageSender.js';
/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggerAndTracer/';

/**
 * A LoggerAndTracer
 *
 * @category Services
 */
export class Type extends Context.Service<
  Type,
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
      // Queue used to buffer logs and traces
      const loggingQueue = yield* Queue.unbounded<
        LoggingSpan.Type | LoggingSpanEvent.Type,
        Cause.Done
      >();

      // Build our tracerLogger. Record the log lines as events on the active `Tracer.Span` (same as `Logger.tracerLogger` which it uses) but adds the `Fiber`, the `logLevel` and the `Cause` as extra attributes
      const tracerLogger = Logger.make((options) => {
        const { fiber, logLevel, cause } = options;
        const { context } = fiber;
        const currentLogAnnotations = References.CurrentLogAnnotations;

        fiber.setContext(
          Context.add(context, currentLogAnnotations, {
            ...Context.get(context, currentLogAnnotations),
            [LoggingSpanEvent.loggingContextKey]: new LoggingContext.Type({
              fiber,
              logLevel,
              cause,
            }),
          }),
        );
        Logger.tracerLogger.log(options);
        fiber.setContext(context);
      });

      // Build our Tracer. Wrap the current `Tracer` like `DevToolsClient.makeTracer` does but `Tracer.Span` creation, event recording and completion are sent to `loggingQueue` instead of `DevToolsServer` and the current `fiber` is added as extra attributes
      const tracer = yield* pipe(
        // Use `DevToolsClient.makeTracer
        DevToolsClient.makeTracer,
        // but make it send its messages to the `loggingQueue`
        Effect.provideService(DevToolsClient.DevToolsClient, {
          sendUnsafe: (message) => {
            if (!Queue.offerUnsafe(loggingQueue, message))
              console.error(
                `Following message could not be logged because logging queue was closing: ${message.name}`,
              );
          },
        }),
        Effect.map((internalTracer) =>
          Tracer.make({
            span: (options) => {
              const span = internalTracer.span(options);
              const fiber = Fiber.getCurrent();
              if (fiber !== undefined) span.attribute(LoggingSpan.fiberKey, fiber);

              return span;
            },
            context: internalTracer.context,
          }),
        ),
      );

      // Build the rest of the Layer with our tracer and our tracerLogger provided so we can use `withSpan`
      return yield* Effect.gen(function* () {
        // Used to defer starting sending the messages of the loggingQueue to the backend until the backend target has been read from the configuration file
        const loggingParams = yield* Deferred.make<{
          readonly loggingMode: ProgConfig.LoggingMode;
          readonly minLogLevel: LogLevel.LogLevel;
        }>();

        const defaultLoggingContext = new LoggingContext.Type({
          fiber: yield* Effect.fiber,
          logLevel: 'Warn',
          cause: Cause.empty,
        });

        // Fork a `Fiber` in charge of emptying the `loggingQueue` and sending its content to the chosen backend when it receives the start signal. This `Fiber` needs not outlive the `Layer`, hence `Effect.forkScoped`
        const fiberId = yield* Effect.forkScoped(
          Effect.gen(function* () {
            // Wait for the `Start` method to give start signal
            const { loggingMode, minLogLevel } = yield* Deferred.await(loggingParams);

            yield* Effect.log(
              `Using '${loggingMode}' mode with '${minLogLevel}' as minimum log level`,
            );

            return yield* Effect.gen(function* () {
              const { sendSpan, sendSpanEvent } = yield* LoggingMessageSender.Type;
              // Traces must always be sent if minLogLevel !== 'None', otherwise we may send a `SpanEvent` and not send its containing `Span`
              const conditionalSendSpan = minLogLevel === 'None' ? () => {} : sendSpan;

              return yield* pipe(
                loggingQueue,
                // Ends when `loggingQueue` is done
                Stream.fromQueue,
                Stream.map(
                  flow(
                    MMatch.make,
                    MMatch.when(LoggingSpan.has, conditionalSendSpan),
                    MMatch.when(LoggingSpanEvent.has, (spanEvent) => {
                      const loggingContext = Option.getOrElse(
                        LoggingSpanEvent.toLoggingContext(spanEvent),
                        () => defaultLoggingContext,
                      );
                      // Let specific LoggingMessageSender decide what to do if `loggingContext` is not present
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
              Effect.provide(LoggingMessageSender.Layers.get(loggingMode)),
              Effect.withSpan('Handling logging queue'),
            );
          }),
        ).pipe(Effect.withSpan('Logging and tracing Fiber'));

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            // End the `loggingQueue` so it will not accept new messages
            yield* Queue.end(loggingQueue);
            // In case the `.start` method is never called (error in the program before configuration is read), free the logging `Fiber` now and log everything to the console. If it has already been freed, this is a no op
            yield* Deferred.succeed(loggingParams, {
              loggingMode: 'ConsoleLogging' as const,
              minLogLevel: 'All',
            });
            yield* Fiber.join(fiberId);
          }),
        );

        return Layer.mergeAll(
          // Set logging and tracing parameters. No need to activate tracing, it is by default
          Layer.succeedContext(
            pipe(
              Context.make(References.MinimumLogLevel, 'All'),
              Context.add(Tracer.MinimumTraceLevel, 'All'),
              Context.add(References.CurrentLogLevel, LoggingMessageSender.defaultLogLevel),
              Context.add(Tracer.CurrentTraceLevel, LoggingMessageSender.defaultLogLevel),
            ),
          ),

          // Remove the current logger and replace the current tracerLogger with our own
          Logger.layer([tracerLogger]),

          // Provide our tracer
          Layer.succeedContext(Context.make(Tracer.Tracer, tracer)),

          // Implement the start method
          Layer.succeed(Type, {
            start: ({ minLogLevel, loggingMode }) =>
              Effect.gen(function* () {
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
          }),
        );
      }).pipe(
        Effect.withSpan("Building tracing and logging Layer's"),
        Effect.provide(Logger.layer([tracerLogger])),
        Effect.withTracer(tracer),
      );
    }),
  );

  /** Runnable implementation of the service */
  static live = Layer.provide(Type.layer, LoggingMessageSender.Layers.layer);
}
