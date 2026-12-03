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

import { NodeFileSystem } from '@effect/platform-node';
import type { FileSystem } from 'effect';
import {
  Array,
  BigInt,
  Cause,
  Context,
  Duration,
  Effect,
  Fiber,
  HashSet,
  Layer,
  LayerMap,
  Logger,
  LogLevel,
  Option,
  Queue,
  Record,
  References,
  String,
  Tracer,
  pipe,
  Schema,
  type PlatformError,
  Result,
  MutableRef,
} from 'effect';
import { DevToolsClient, DevToolsSchema } from 'effect/devtools';
import { Socket } from 'effect/socket';

import { MMatch, MString } from '@parischap/effect-lib';

import type * as ProgConfig from './ProgConfig.js';

import * as PopError from '../errors/PopError.js';
import * as Constants from './Constants.js';

/**
 * Module tag.
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/services/LoggerAndTracer/';

/** Returns true if a string starts with the `moduleTag` */
const startsWithModuleTag = String.startsWith(moduleTag);

/** Returns true if a string starts with `effect.` */
const startsWithEffectKey = String.startsWith('effect.');

/** Key of the attribute that holds the `Fiber` in which a message was emitted */
const fiberKey = `${moduleTag}fiber`;

/** Key of the attribute that holds the `LogLevel` of a message */
const logLevelKey = `${moduleTag}logLevel`;

/** Key of the attribute that holds the `Cause` of a message */
const causeKey = `${moduleTag}cause`;

/** Message sent by the `Tracer` and the `Logger`: a snapshot of a span or an event of a span */
type Message = DevToolsSchema.Span | DevToolsSchema.SpanEvent;

/** Type-guard for a Span */
const isSpan = Schema.is(DevToolsSchema.Span);
/** Type-guard for a SpanEvent */
const isSpanEvent = Schema.is(DevToolsSchema.SpanEvent);

const logLevels: HashSet.HashSet<string> = HashSet.fromIterable(LogLevel.values);

/** Type guard that returns true if `u` is a `LogLevel` */
const isLogLevel = (u: string): u is LogLevel.LogLevel => HashSet.has(u)(logLevels);

/** Url of the DevToolsServer */
const devToolsUrl = 'ws://localhost:34437';

/** Service that sends a Message to a Logging backend */
class SendMessage extends Context.Service<
  SendMessage,
  {
    /** Sends a message to the SendMessage */
    readonly send: (
      message: Message,
    ) => Result.Result<void, PopError.Type | PlatformError.PlatformError>;
  }
>()(`${moduleTag}SendMessage`) {
  /** Builds an implementation from a Logger */
  private static liveFromLogger(logger: Logger.Logger<unknown, void>): Layer.Layer<SendMessage> {
    return Layer.succeed(SendMessage, {
      send: (message) =>
        Result.gen(function* () {
          const {
            fiber,
            logLevel,
            cause,
            text,
            attributes,
            nanoTimestamp,
          }: {
            readonly fiber: unknown;
            readonly logLevel: unknown;
            readonly cause: unknown;
            readonly text: string;
            readonly attributes: Record<string, unknown>;
            readonly nanoTimestamp: bigint;
          } = pipe(
            message,
            MMatch.make,
            MMatch.when(isSpan, (span) => {
              const { attributes } = span;
              return {
                fiber: attributes.get(fiberKey),
                logLevel: attributes.get(logLevelKey),
                cause: attributes.get(causeKey),
                text: `${span.name}/${span.status._tag === 'Started' ? 'Start' : 'End'}`,
                attributes: Record.fromEntries(attributes),
                nanoTimestamp:
                  span.status._tag === 'Started' ? span.status.startTime : span.status.endTime,
              };
            }),
            MMatch.when(isSpanEvent, (spanEvent) => {
              const { attributes } = spanEvent;
              return {
                fiber: attributes?.[fiberKey] as unknown,
                logLevel: attributes?.[logLevelKey] as unknown,
                cause: attributes?.[causeKey] as unknown,
                text: spanEvent.name,
                attributes: attributes ?? {},
                nanoTimestamp: spanEvent.startTime,
              };
            }),
            MMatch.exhaustive,
          );

          const validatedFiber = yield* Fiber.isFiber(fiber)
            ? Result.succeed(fiber)
            : Result.fail(
                new PopError.Type({
                  messages: [
                    `Tried to log from inconsistent 'Fiber': ${MString.fromUnknown(fiber)}`,
                  ],
                }),
              );

          const validatedLogLevel = yield* String.isString(logLevel) && isLogLevel(logLevel)
            ? Result.succeed(logLevel)
            : Result.fail(
                new PopError.Type({
                  messages: [
                    `Tried to log with invalid 'LogLevel': ${MString.fromUnknown(logLevel)}`,
                  ],
                }),
              );

          const validatedCause = yield* Cause.isCause(cause)
            ? Result.succeed(cause)
            : Result.fail(
                new PopError.Type({
                  messages: [
                    `Tried to log with inconsistent 'Cause': ${MString.fromUnknown(cause)}`,
                  ],
                }),
              );

          const annotations = {
            ...pipe(
              attributes,
              Record.filter((_, key) => !startsWithEffectKey(key) && !startsWithModuleTag(key)),
            ),
            traceId: message.traceId,
          };

          const validateTimestamp = yield* pipe(
            nanoTimestamp,
            BigInt.divideUnsafe(1_000_000n),
            BigInt.toNumber,
            Result.fromOption(
              () =>
                new PopError.Type({
                  messages: [
                    `Tried to log with inconsistent timestamp: ${MString.fromNonNullablePrimitive(nanoTimestamp)}`,
                  ],
                }),
            ),
          );

          logger.log({
            message: [text, annotations],
            logLevel: validatedLogLevel,
            cause: validatedCause,
            fiber: validatedFiber,
            date: new Date(validateTimestamp),
          });
        }),
    });
  }

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLayer: Layer.Layer<SendMessage, never, DevToolsClient.DevToolsClient> =
    Layer.effect(
      SendMessage,
      Effect.gen(function* () {
        const { sendUnsafe } = yield* DevToolsClient.DevToolsClient;
        return {
          send: (message) => {
            sendUnsafe(
              // Remove our attributes because they can't be serialized and are not needed by DevToolsServer
              pipe(
                message,
                MMatch.make,
                MMatch.when(isSpan, (span) => ({
                  /* oxlint-disable-next-line oxctypescript/no-misused-spread */
                  ...span,
                  attributes: new Map(
                    pipe(
                      span.attributes,
                      Array.fromIterable,
                      Array.filter(([key]) => !startsWithModuleTag(key)),
                    ),
                  ),
                })),
                MMatch.when(isSpanEvent, (spanEvent) => ({
                  ...spanEvent,
                  attributes: pipe(
                    spanEvent.attributes,
                    Option.fromNullishOr,
                    Option.map(Record.filter((_, key) => !startsWithModuleTag(key))),
                    Option.getOrUndefined,
                  ),
                })),
                MMatch.exhaustive,
              ),
            );
            return Result.void;
          },
        };
      }),
    );

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLive: Layer.Layer<SendMessage> = Layer.provide(
    SendMessage.devToolsLayer,
    Layer.provide(
      DevToolsClient.layer,
      Layer.provide(Socket.layerWebSocket(devToolsUrl), Socket.layerWebSocketConstructorGlobal),
    ),
  );

  /** Builds an implementation that sends the messages to the console */
  static consoleLoggingLive: Layer.Layer<SendMessage> = SendMessage.liveFromLogger(
    Logger.defaultLogger,
  );

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLayer: Layer.Layer<
    SendMessage,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Service
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { txtLogFilePath } = yield* Constants.Service;
      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(Logger.formatSimple, Logger.toFile(txtLogFilePath));
      return SendMessage.liveFromLogger(logger);
    }),
  );

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLive: Layer.Layer<SendMessage, PlatformError.PlatformError> = Layer.provide(
    SendMessage.txtLoggingLayer,
    [NodeFileSystem.layer, Constants.Service.live],
  );

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLayer: Layer.Layer<
    SendMessage,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Service
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { jsonLogFilePath } = yield* Constants.Service;
      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(Logger.formatJson, Logger.toFile(jsonLogFilePath));
      return SendMessage.liveFromLogger(logger);
    }),
  );

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLive: Layer.Layer<SendMessage, PlatformError.PlatformError> = Layer.provide(
    SendMessage.jsonLoggingLayer,
    [NodeFileSystem.layer, Constants.Service.live],
  );

  /* We use a LayerMap because the implementation of the SendMessage service depends on external parameters */
  static layerMap = class SendMessageLayerMap extends LayerMap.Service<SendMessageLayerMap>()(
    `${moduleTag}SendMessageLayerMap`,
    {
      layers: {
        DevTools: SendMessage.devToolsLive,
        ConsoleLogging: SendMessage.consoleLoggingLive,
        TxtLogging: SendMessage.txtLoggingLive,
        JsonLogging: SendMessage.jsonLoggingLive,
      },
      idleTimeToLive: Duration.infinity,
    },
  ) {};
}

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
      const loggingMode = MutableRef.make<ProgConfig.LoggingMode>('ConsoleLogging');

      const loggingQueue = yield* Queue.unbounded<Message>();

      /*enqueue: (message) => {
          Queue.offerUnsafe(queue, message);
        },
        dequeue: Queue.take(queue),
        drain: Queue.clear(queue),
        
        */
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
                sendUnsafe: (message) => Queue.offerUnsafe(loggingQueue, message),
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
            return 0 as never;
          }),
        ),
      );
    }),
  );
}
