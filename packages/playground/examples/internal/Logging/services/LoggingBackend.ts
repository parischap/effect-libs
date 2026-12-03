import { NodeFileSystem } from '@effect/platform-node';
import {
  Array,
  Cause,
  Context,
  Effect,
  HashSet,
  Fiber,
  Layer,
  Logger,
  LogLevel,
  Option,
  Record,
  References,
  String,
  Tracer,
  pipe,
} from 'effect';
import { DevToolsClient } from 'effect/devtools';
import { Socket } from 'effect/socket';

import * as Constants from '../../services/Constants.js';
import * as ProgConfig from '../../services/ProgConfig.js';
import * as LoggingQueue from './LoggingQueue.js';

/** Function that sends a message to the logging backend */
type Send = (message: LoggingQueue.Message) => Effect.Effect<void>;

const logLevelSet = HashSet.make(LogLevel.values);

const isLogLevel = (u: unknown): u is LogLevel.LogLevel => HashSet.has(logLevelSet, u);

/** Returns the attributes of `message` */
const attributesOf = (message: LoggingQueue.Message): ReadonlyMap<string, unknown> =>
  message._tag === 'Span'
    ? message.attributes
    : new Map(
        pipe(
          message.attributes,
          Option.fromNullishOr,
          Option.map(Record.toEntries),
          Option.getOrElse(() => []),
        ),
      );

/** Returns the date at which `message` was emitted */
const dateOf = (message: LoggingQueue.Message): Date => {
  const nanoseconds =
    message._tag === 'SpanEvent'
      ? message.startTime
      : message.status._tag === 'Started'
        ? message.status.startTime
        : message.status.endTime;
  return new Date(Number(nanoseconds / 1_000_000n));
};

/**
 * Returns the text of `message`
 *
 * @category Getters
 */
const textOf = (message: LoggingQueue.Message): string =>
  message._tag === 'SpanEvent'
    ? message.name
    : `${message.name}/${message.status._tag === 'Started' ? 'Start' : 'End'}`;

/**
 * Returns the attributes of `message` that are not internal to `effect` or to `LogBuffering`, plus
 * the id of its trace. It simulates the annotations that `logger.log` cannot be given
 *
 * @category Getters
 */
const annotationsOf = (message: LoggingQueue.Message): Record<string, unknown> => ({
  ...pipe(
    message,
    attributesOf,
    Array.fromIterable,
    Array.filter(
      ([key]) =>
        !String.startsWith('effect.')(key) && !String.startsWith(LoggerAndTracer.moduleTag)(key),
    ),
    Record.fromEntries,
  ),
  traceId: message.traceId,
});

/**
 * Builds a `Handler` that sends the messages that are at least at `minLogLevel` to `logger`. It
 * uses the `log` method of `logger` (not `Effect.log`) so the original fiber and date are used
 *
 * @category Constructors
 */
const makeLoggerHandler =
  ({
    logger,
    minLogLevel,
  }: {
    readonly logger: Logger.Logger<unknown, void>;
    readonly minLogLevel: LogLevel.LogLevel;
  }): Handler =>
  (message) =>
    Effect.gen(function* () {
      const attributes = attributesOf(message);
      const fiberAttribute = attributes.get(LoggerAndTracer.fiberKey);
      const logLevelAttribute = attributes.get(LoggerAndTracer.logLevelKey);
      const causeAttribute = attributes.get(LoggerAndTracer.causeKey);

      const text = textOf(message);
      const [fiber, logLevel, messageParts] =
        Fiber.isFiber(fiberAttribute) && isLogLevel(logLevelAttribute)
          ? ([fiberAttribute, logLevelAttribute, [text, annotationsOf(message)]] as const)
          : ([
              yield* Effect.fiber,
              'Warn',
              [
                `Tried to log the following message out of a Fiber: ${text}`,
                annotationsOf(message),
              ],
            ] as const);

      if (LogLevel.isGreaterThanOrEqualTo(minLogLevel)(logLevel))
        logger.log({
          message: messageParts,
          logLevel,
          cause: Cause.isCause(causeAttribute) ? causeAttribute : Cause.empty,
          fiber,
          date: dateOf(message),
        });
    });

/**
 * Builds a `Layer` that dequeues the messages of `LogMessage` in a child `Fiber` and gives them to
 * the `Handler` built by `makeHandler`. When the `Fiber` is interrupted, the messages that are left
 * are given to the `Handler` too. `makeHandler` runs when the `Layer` is built, i.e. before the
 * first message is dequeued
 *
 * @category Constructors
 */
const makeConsumer = <E, R>(makeHandler: Effect.Effect<Handler, E, R>) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const handle = yield* makeHandler;
      const { dequeue, drain } = yield* LoggingQueue.Type;

      yield* pipe(
        dequeue,
        Effect.flatMap(handle),
        Effect.forever,
        Effect.ensuring(
          pipe(
            drain,
            Effect.flatMap((messages) => Effect.forEach(messages, handle, { discard: true })),
          ),
        ),
        Effect.forkChild(),
      );
    }),
  );

/**
 * Builds a `Handler` that sends the messages to the DevToolsServer. The attributes added by
 * `LogBuffering` are removed because they cannot be serialized
 *
 * @category Constructors
 */
const makeDevToolsHandler = Effect.gen(function* () {
  const { sendUnsafe } = yield* DevToolsClient.DevToolsClient;

  const handler: Handler = (message) =>
    Effect.sync(() =>
      sendUnsafe(
        message._tag === 'Span'
          ? {
              _tag: message._tag,
              spanId: message.spanId,
              traceId: message.traceId,
              name: message.name,
              sampled: message.sampled,
              attributes: new Map(
                pipe(
                  Array.fromIterable(message.attributes),
                  Array.filter(([key]) => !String.startsWith(LoggingQueue.moduleTag)(key)),
                ),
              ),
              status: message.status,
              parent: message.parent,
            }
          : {
              _tag: message._tag,
              traceId: message.traceId,
              spanId: message.spanId,
              name: message.name,
              startTime: message.startTime,
              attributes: pipe(
                Option.fromNullishOr(message.attributes),
                Option.map(Rec.filter((_, key) => !String.startsWith(LoggingQueue.moduleTag)(key))),
                Option.getOrUndefined,
              ),
            },
      ),
    );
  return handler;
});

/**
 * Layer that is provided once the configuration is known. It starts dequeueing the messages
 * buffered by `LogBuffering` and sends them where `ProgConfig.loggingMode` says (or discards them
 * if `ProgConfig.minLogLevel` is `None`)
 *
 * @category Layers
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { loggingMode, minLogLevel } = yield* ProgConfig.Service;

    const levelsLayer = Layer.succeedContext(
      pipe(
        Context.make(References.MinimumLogLevel, minLogLevel),
        Context.add(Tracer.MinimumTraceLevel, minLogLevel),
      ),
    );

    if (minLogLevel === 'None')
      return Layer.mergeAll(
        levelsLayer,
        Logger.layer([]),
        Layer.succeedContext(Context.make(References.TracerEnabled, false)),
        makeConsumer(Effect.succeed<Handler>(() => Effect.void)),
      );

    const makeFileLoggerHandler = (
      getPath: (constants: Context.Service.Shape<typeof Constants.Service>) => string,
      format: Logger.Logger<unknown, string>,
    ) =>
      Effect.gen(function* () {
        const constants = yield* Constants.Service;
        const logger = yield* pipe(format, Logger.toFile(getPath(constants)));
        return makeLoggerHandler({ logger, minLogLevel });
      });

    return Layer.mergeAll(
      levelsLayer,
      loggingMode === 'DevTools'
        ? pipe(
            makeConsumer(makeDevToolsHandler),
            Layer.provide(
              pipe(
                DevToolsClient.layer,
                Layer.provide(
                  pipe(
                    Socket.layerWebSocket(devToolsUrl),
                    Layer.provide(Socket.layerWebSocketConstructorGlobal),
                  ),
                ),
              ),
            ),
          )
        : loggingMode === 'ConsoleLogging'
          ? makeConsumer(
              Effect.succeed(makeLoggerHandler({ logger: Logger.defaultLogger, minLogLevel })),
            )
          : loggingMode === 'TxtLogging'
            ? makeConsumer(
                makeFileLoggerHandler(({ txtLogFilePath }) => txtLogFilePath, Logger.formatSimple),
              )
            : makeConsumer(
                makeFileLoggerHandler(({ jsonLogFilePath }) => jsonLogFilePath, Logger.formatJson),
              ),
    );
  }),
);

/**
 * Runnable layer
 *
 * @category Layers
 */
export const live = Layer.provide(layer, [NodeFileSystem.layer, Constants.Service.live]);
