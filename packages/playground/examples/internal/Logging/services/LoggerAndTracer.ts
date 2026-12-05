/**
 * Service that uses the `Logger.tracerLogger` to log to the console, txt or JSON files or to the
 * DevTools tracing backend. Using Tracer.Span's and their events allows us to retrieve the names of
 * the tracing spans in the logs.
 *
 * This service can be provided at the very start of the program before the `minLogLevel` and
 * `loggingMode` are read from the configuration file. At this point, it records logs and traces in
 * a `Queue`. It offers a `start` which receives the `minLogLevel` and `loggingMode` when they are
 * available. It then starts emptying the Queue to the chosen logging destination. If an error
 * occurs before the start function is ever called, the Queue is drained to the console.
 */

import type { LogLevel } from 'effect';
import {
  Cause,
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  LayerMap,
  Logger,
  Queue,
  References,
  String,
  Tracer,
  pipe,
  flow,
  Deferred,
} from 'effect';
import { DevToolsClient } from 'effect/devtools';

import { MFunction } from '@parischap/effect-lib';

import type * as ProgConfig from '../../services/ProgConfig.js';


/**
 * Module tag.
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggerAndTracer/';

/** Returns true if a string starts with `effect.` */
const startsWithEffectKey = String.startsWith('effect.');

/* We use a LayerMap because the implementation of the LoggingMessageSender service depends on external parameters */
class SendMessageLayerMap extends LayerMap.Service<SendMessageLayerMap>()(
  `${moduleTag}SendMessageLayerMap`,
  {
    layers: {
      DevTools: LoggingMessageSender.devToolsLive,
      ConsoleLogging: LoggingMessageSender.consoleLoggingLive,
      TxtLogging: LoggingMessageSender.txtOrConsoleLoggingLive,
      JsonLogging: LoggingMessageSender.jsonOrConsoleLoggingLive,
    },
    idleTimeToLive: Duration.infinity,
  },
) {}

/**
 * Service that buffers logs and traces until its start method is called. It then sends them to the
 * chosen backend
 *
 * @category Services
 */
export class Type extends Context.Service<
  Type,
  {
    /** Adds a message to the buffer. Synchronous because the `Tracer` and the `Logger` are */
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
      const loggingQueue = yield* Queue.unbounded<Message, Cause.Done>();

      // Used to defer starting sending the messages of the loggingQueue to the backend until the backend target has been read from the configuration file
      const loggingParams = yield* Deferred.make<{
        readonly loggingMode: ProgConfig.LoggingMode;
        readonly minLogLevel: LogLevel.LogLevel;
      }>();

      // Fork a Fiber in charge of emptying the loggingQueue and sending its content to the chosen backend when it receives the start signal. This `Fiber` needs not outlive the `Layer`, hence `Effect.forkScoped`
      const fiberId = yield* Effect.forkScoped(
        Effect.gen(function* () {
          // Wait for the `Start` method to give start signal
          const { loggingMode, minLogLevel } = yield* Deferred.await(loggingParams);
          return yield* Effect.provide(
            Effect.gen(function* () {
              const { send } = yield* LoggingMessageSender;
              const sendWithLogLevel = flow(send(minLogLevel), Effect.fromResult);
              return yield* pipe(
                loggingQueue,
                Queue.take,
                Effect.flatMap(sendWithLogLevel),
                // Will stop when the Queue is done
                Effect.forever,
              );
            }),
            SendMessageLayerMap.get(loggingMode),
          );
        }),
      );

      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          // End the `loggingQueue`, it may not accept new messages
          yield* Queue.end(loggingQueue);
          // In case the `.start` method is never called (error in the program before configuration is read), free the logging `Fiber` now and log everything to the console
          yield* Deferred.succeed(loggingParams, {
            loggingMode: 'ConsoleLogging' as const,
            minLogLevel: 'All',
          });
          //yield* Fiber.join(fiberId);
        }),
      );

      return Layer.mergeAll(
        // Set logging and tracing parameters. No need to activate tracing, it is by default
        Layer.succeedContext(
          pipe(
            Context.make(References.MinimumLogLevel, 'All'),
            Context.add(Tracer.MinimumTraceLevel, 'All'),
            Context.add(References.CurrentLogLevel, 'Debug'),
            Context.add(Tracer.CurrentTraceLevel, 'Debug'),
          ),
        ),

        /**
         * Removes the current logger and replaces the current tracerLogger with one that records
         * the log lines as events on the active `Tracer.Span` (same as `Logger.tracerLogger` which
         * it uses) but adds the `Fiber`, the `logLevel` and the `Cause` as extra attributes
         */
        Logger.layer([
          Logger.make((options) => {
            const { fiber, logLevel, cause } = options;
            const { context } = fiber;

            fiber.setContext(
              pipe(
                context,
                Context.add(References.CurrentLogAnnotations, {
                  ...fiber.getRef(References.CurrentLogAnnotations),
                  [fiberKey]: fiber,
                  [logLevelKey]: logLevel,
                  [causeKey]: cause,
                }),
              ),
            );
            Logger.tracerLogger.log(options);
            fiber.setContext(context);
          }),
        ]),

        /**
         * Wraps the current `Tracer` like `DevToolsClient.makeTracer` does but `Tracer.Span`
         * creation, event recording and completion are sent to `loggingQueue` instead of
         * `DevToolsServer` and `fiberKey`, `logLevelKey`, and `causeKey` are added as extra
         * attributes
         */
        Layer.effectContext(
          Effect.gen(function* () {
            // Use `DevToolsClient.makeTracer `but make it send its messages to the `loggingQueue`
            const internalTracer = yield* Effect.provideService(
              DevToolsClient.makeTracer,
              DevToolsClient.DevToolsClient,
              {
                sendUnsafe: (message) => {
                  if (!Queue.offerUnsafe(loggingQueue, message))
                    console.error(
                      `Following message could not be logged because logging queue was closing: ${message.name}`,
                    );
                },
              },
            );

            return Context.make(
              Tracer.Tracer,
              Tracer.make({
                span: (options) => {
                  const span = internalTracer.span(options);
                  const fiber = Fiber.getCurrent();
                  if (fiber !== undefined) {
                    span.attribute(fiberKey, fiber);
                    span.attribute(logLevelKey, fiber.getRef(Tracer.CurrentTraceLevel));
                    span.attribute(causeKey, Cause.empty);
                  }
                  return span;
                },
                context: internalTracer.context,
              }),
            );
          }),
        ),

        /** Implements the start method */
        Layer.effect(
          Type,
          Effect.gen(function* () {
            yield* Effect.void;
            return {
              start: ({ minLogLevel, loggingMode }) =>
                Effect.gen(function* () {
                  // Update logging and tracing parameters
                  const fiber = yield* Effect.fiber;
                  const { context } = fiber;
                  fiber.setContext(
                    pipe(
                      context,
                      Context.add(References.MinimumLogLevel, minLogLevel),
                      Context.add(Tracer.MinimumTraceLevel, minLogLevel),
                      MFunction.fIfTrue({
                        condition: minLogLevel === 'None',
                        f: flow(
                          Context.add(References.TracerEnabled, false),
                          Context.add(Logger.CurrentLoggers, new Set()),
                        ),
                      }),
                    ),
                  );

                  // Free the logging Fiber
                  yield* Deferred.succeed(loggingParams, { loggingMode, minLogLevel });
                }),
            };
          }),
        ),
      );
    }),
  );

  /** Runnable implementation of the service */
  static live = Layer.provide(Type.layer, SendMessageLayerMap.layer);
}

/*enqueue: (message) => {
          Queue.offerUnsafe(queue, message);
        },
        dequeue: Queue.take(queue),
        drain: Queue.clear(queue),
        
        */
/*Effect.ensuring(
          pipe(
            drain,
            Effect.flatMap((messages) => Effect.forEach(messages, handle, { discard: true })),
          ),
        ),*/
