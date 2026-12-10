/**
 * Module that sends a `LoggingMessage` to diverse backends : the console, txt/JSON files or the
 * vscode DevTools extension
 */

import { NodeFileSystem } from '@effect/platform-node';
import type { Config, FileSystem, PlatformError } from 'effect';
import {
  LogLevel,
  Cause,
  Context,
  Effect,
  Layer,
  Logger,
  pipe,
  Duration,
  LayerMap,
  BigInt,
  Option,
  flow,
  Clock,
  MutableList,
} from 'effect';
import { DevToolsClient } from 'effect/devtools';
import { Socket } from 'effect/socket';

import { MFunction, MString } from '@parischap/effect-lib';

import type * as LoggingContext from '../models/LoggingContext.js';

import * as Constants from '../../services/Constants.js';
import * as ProgConfig from '../../services/ProgConfig.js';
import * as LoggingSpan from '../models/LoggingSpan.js';
import * as LoggingSpanEvent from '../models/LoggingSpanEvent.js';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggingInterface/';

/** Url of the DevToolsServer */
const devToolsUrl = 'ws://localhost:34437';

/**
 * The Logmlevel at which logging and tracing must take place by default
 *
 * @category Constants
 */
export const defaultLogLevel: LogLevel.Severity = 'Debug';

/**
 * A LoggingInterface
 *
 * @category Services
 */
export class LoggingInterface extends Context.Service<
  LoggingInterface,
  {
    /** Sends a Span */
    readonly sendSpan: (span: LoggingSpan.LoggingSpan) => void;
    /** Sends a SpanEvent */
    readonly sendSpanEvent: (params: {
      readonly spanEvent: LoggingSpanEvent.LoggingSpanEvent;
      readonly loggingContext: LoggingContext.LoggingContext;
      readonly usesDefaultLoggingContext: boolean;
    }) => void;
  }
>()(moduleTag) {
  /** Builds an implementation from a Logger used as backend */
  private static liveFromLogger(
    logger: Logger.Logger<unknown, void>,
  ): Layer.Layer<LoggingInterface> {
    return Layer.effect(
      LoggingInterface,
      Effect.gen(function* () {
        const defaultLoggingFiber = yield* Effect.fiber;

        return {
          sendSpan: (span) => {
            const message = MutableList.make<unknown>();

            const fiber = pipe(
              span,
              LoggingSpan.toFiber,
              Option.getOrElse(() => {
                MutableList.append(
                  message,
                  'Following message is logged using default logging fiber. ',
                );
                return defaultLoggingFiber;
              }),
            );

            const timestamp = pipe(
              span,
              LoggingSpan.toNanoTimestamp,
              BigInt.divideUnsafe(1_000_000n),
              BigInt.toNumber,
              Option.getOrElse(() => {
                MutableList.append(message, 'Following message had erroneous timestamp. ');
                return defaultLoggingFiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
              }),
            );

            MutableList.append(message, LoggingSpan.toLoggingMessage(span));

            MutableList.append(message, {
              ...LoggingSpan.toAnnotations(span),
              traceId: span.traceId,
            });

            logger.log({
              message: MutableList.toArray(message),
              logLevel:
                LogLevel.isLessThan(defaultLogLevel, 'Warn') && message.length > 2
                  ? 'Warn'
                  : defaultLogLevel,
              cause: Cause.empty,
              fiber,
              date: new Date(timestamp),
            });
          },

          sendSpanEvent: ({ spanEvent, loggingContext, usesDefaultLoggingContext }) => {
            const message = MutableList.make<unknown>();

            if (usesDefaultLoggingContext)
              MutableList.append(
                message,
                'Following message is logged using default logging context. ',
              );

            const timestamp = pipe(
              spanEvent,
              LoggingSpanEvent.toNanoTimestamp,
              BigInt.divideUnsafe(1_000_000n),
              BigInt.toNumber,
              Option.getOrElse(() => {
                MutableList.append(message, 'Following message had erroneous timestamp. ');
                return loggingContext.fiber.getRef(Clock.Clock).currentTimeMillisUnsafe();
              }),
            );

            MutableList.append(message, spanEvent.name);

            MutableList.append(message, {
              ...LoggingSpanEvent.toAnnotations(spanEvent),
              traceId: spanEvent.traceId,
            });

            const { logLevel } = loggingContext;

            logger.log({
              message: MutableList.toArray(message),
              logLevel:
                LogLevel.isLessThan(logLevel, 'Warn') && message.length > 2 ? 'Warn' : logLevel,
              cause: loggingContext.cause,
              fiber: loggingContext.fiber,
              date: new Date(timestamp),
            });
          },
        };
      }),
    );
  }

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLayer: Layer.Layer<LoggingInterface, never, DevToolsClient.DevToolsClient> =
    Layer.effect(
      LoggingInterface,
      Effect.gen(function* () {
        const { sendUnsafe } = yield* DevToolsClient.DevToolsClient;
        return {
          sendSpan: flow(
            // Remove `LoggingSpanEvent.fiberKey` attribute before sending it: it cannot be serialized and the `DevToolsServer` does not need it
            LoggingSpan.clean,
            sendUnsafe,
          ),
          sendSpanEvent: ({ spanEvent, usesDefaultLoggingContext }) =>
            pipe(
              spanEvent,
              // Remove `LoggingSpanEvent.loggingContextKey` attribute before sending it: it cannot be serialized and the `DevToolsServer` does not need it
              LoggingSpanEvent.clean,
              MFunction.fIfTrue({
                condition: usesDefaultLoggingContext,
                f: LoggingSpanEvent.toWarning(
                  MString.prepend('Following message was logged without logging context. '),
                ),
              }),
              sendUnsafe,
            ),
        };
      }),
    ).pipe(Layer.withSpan('Building LoggingInterface Layer for DevTools backend'));

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLive: Layer.Layer<LoggingInterface> = Layer.provide(
    LoggingInterface.devToolsLayer,
    Layer.provide(
      DevToolsClient.layer,
      Layer.provide(Socket.layerWebSocket(devToolsUrl), Socket.layerWebSocketConstructorGlobal),
    ),
  ).pipe(Layer.withSpan('Building LoggingInterface live Layer for DevTools backend'));

  /** Builds an implementation that sends the messages to the console */
  static consoleLoggingLive: Layer.Layer<LoggingInterface> = LoggingInterface.liveFromLogger(
    Logger.defaultLogger,
  ).pipe(Layer.withSpan('Building LoggingInterface live Layer for console backend'));

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLayer: Layer.Layer<
    LoggingInterface,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Constants | ProgConfig.ProgConfig
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { txtLogFilePath, retryPolicy } = yield* Constants.Constants;
      const { replaceLogFile } = yield* ProgConfig.ProgConfig;

      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(
        Logger.formatSimple,
        Logger.toFile(txtLogFilePath, { flag: replaceLogFile ? 'w' : 'a' }),
        Effect.retry(retryPolicy),
      );
      return LoggingInterface.liveFromLogger(logger);
    }),
  ).pipe(Layer.withSpan('Building LoggingInterface Layer for txt file backend'));

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLive: Layer.Layer<
    LoggingInterface,
    Config.ConfigError | PlatformError.PlatformError
  > = LoggingInterface.txtLoggingLayer.pipe(
    Layer.provide([NodeFileSystem.layer, Constants.Constants.live, ProgConfig.ProgConfig.live]),
    Layer.withSpan('Building LoggingInterface live Layer for txt file backend'),
  );

  /**
   * Builds an implementation that sends the messages to a txt file, or reverts to console logging
   * if the file can't be opened. If the file can't be opened, the program is probably very
   * unstable. But it's important to get the logs all the same to try and understand what is
   * happening
   */
  static txtOrConsoleLoggingLive: Layer.Layer<LoggingInterface> =
    LoggingInterface.txtLoggingLive.pipe(
      Layer.catch(() =>
        Layer.unwrap(
          Effect.gen(function* () {
            yield* Effect.logWarning(
              `LoggingInterface Layer failure. Falling back to console backend`,
            );
            return LoggingInterface.consoleLoggingLive;
          }),
        ),
      ),
      Layer.withSpan(
        'Building LoggingInterface live Layer for txt file backend with console fallback',
      ),
    );

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLayer: Layer.Layer<
    LoggingInterface,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Constants | ProgConfig.ProgConfig
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { jsonLogFilePath, retryPolicy } = yield* Constants.Constants;
      const { replaceLogFile } = yield* ProgConfig.ProgConfig;
      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(
        Logger.formatJson,
        Logger.toFile(jsonLogFilePath, { flag: replaceLogFile ? 'w' : 'a' }),
        Effect.retry(retryPolicy),
      );
      return LoggingInterface.liveFromLogger(logger);
    }),
  ).pipe(Layer.withSpan('Building LoggingInterface Layer for JSON file backend'));

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLive: Layer.Layer<
    LoggingInterface,
    Config.ConfigError | PlatformError.PlatformError
  > = LoggingInterface.jsonLoggingLayer.pipe(
    Layer.provide([NodeFileSystem.layer, Constants.Constants.live, ProgConfig.ProgConfig.live]),
    Layer.withSpan('Building LoggingInterface live Layer for JSON file backend'),
  );

  /**
   * Builds an implementation that sends the messages to a json file, or reverts to console logging
   * if the file can't be opened. If the file can't be opened, the program is probably very
   * unstable. But it's important to get the logs all the same to try and understand what is
   * happening
   */
  static jsonOrConsoleLoggingLive: Layer.Layer<LoggingInterface> =
    LoggingInterface.jsonLoggingLive.pipe(
      Layer.catch(() =>
        Layer.unwrap(
          Effect.gen(function* () {
            yield* Effect.logWarning(
              `LoggingInterface Layer failure. Falling back to console backend`,
            );
            return LoggingInterface.consoleLoggingLive;
          }),
        ),
      ),
      Layer.withSpan(
        'Building LoggingInterface live Layer for JSON file backend with console fallback',
      ),
    );
}

/**
 * LayerMap that groups all live implementations (only one is built depending on the configuration)
 *
 * @category Services
 */
export class Layers extends LayerMap.Service<Layers>()(`${moduleTag}Layers`, {
  layers: {
    DevTools: LoggingInterface.devToolsLive,
    ConsoleLogging: LoggingInterface.consoleLoggingLive,
    TxtLogging: LoggingInterface.txtOrConsoleLoggingLive,
    JsonLogging: LoggingInterface.jsonOrConsoleLoggingLive,
  } satisfies Record<ProgConfig.LoggingMode, Layer.Layer<LoggingInterface>>,
  idleTimeToLive: Duration.infinity,
}) {}
