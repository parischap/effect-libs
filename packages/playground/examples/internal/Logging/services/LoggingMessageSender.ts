/** Module that sends a LoggingMessage to diverse backends */

import { NodeFileSystem } from '@effect/platform-node';
import type { FileSystem } from 'effect';
import {
  Cause,
  Context,
  Effect,
  Layer,
  Logger,
  LogLevel,
  Record,
  pipe,
  type PlatformError,
  Result,
  Fiber,
} from 'effect';
import { DevToolsClient } from 'effect/devtools';
import { Socket } from 'effect/socket';

import * as LoggingMessage from '../models/LoggingMessage.js';
import * as Constants from './Constants.js';

/**
 * Module tag.
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggingMessageSender/';

/** Url of the DevToolsServer */
const devToolsUrl = 'ws://localhost:34437';

/** Service that sends a Message to a Logging backend */
export class Type extends Context.Service<
  Type,
  {
    /** Sends a message */
    readonly send: (minLogLevel: LogLevel.LogLevel) => (message: LoggingMessage.Type) => void;
  }
>()(moduleTag) {
  /** Builds an implementation from a Logger used as backend */
  private static liveFromLogger(logger: Logger.Logger<unknown, void>): Layer.Layer<Type> {
    return Layer.succeed(Type, {
      send: (minLogLevel) => (message) => {
        const {
          validatedFiber,
          validatedLogLevel,
          validatedCause,
          text,
          attributes,
          validatedTimestamp,
        } = LoggingMessage.decode(message);

        const fiber = Result.getOrElse(validatedFiber, (c) => {
          return Fiber.getCurrent();
        });

        const logLevel = Result.getOrElse(validatedLogLevel, (e) => {
          return 'All' as const;
        });
        if (LogLevel.isLessThan(logLevel, minLogLevel)) return;

        const annotations = {
          ...pipe(
            attributes,
            Record.filter((_, key) => !startsWithEffectKey(key) && !startsWithModuleTag(key)),
          ),
          traceId: message.traceId,
        };

        logger.log({
          message: [text, annotations],
          logLevel,
          cause: validatedCause,
          fiber: validatedFiber,
          date: new Date(validatedTimestamp),
        });
      },
    });
  }

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLayer: Layer.Layer<Type, never, DevToolsClient.DevToolsClient> = Layer.effect(
    Type,
    Effect.gen(function* () {
      const { sendUnsafe } = yield* DevToolsClient.DevToolsClient;
      return {
        send: (minLogLevel) => (message) =>
          Result.gen(function* () {
            const { validatedLogLevel } = yield* decodeMessage(message);

            if (LogLevel.isGreaterThanOrEqualTo(validatedLogLevel, minLogLevel))
              sendUnsafe(stripMessage(message));
          }),
      };
    }),
  );

  /** Builds an implementation that sends the messages to the DevToolsServer */
  static devToolsLive: Layer.Layer<Type> = Layer.provide(
    Type.devToolsLayer,
    Layer.provide(
      DevToolsClient.layer,
      Layer.provide(Socket.layerWebSocket(devToolsUrl), Socket.layerWebSocketConstructorGlobal),
    ),
  );

  /** Builds an implementation that sends the messages to the console */
  static consoleLoggingLive: Layer.Layer<Type> = Type.liveFromLogger(Logger.defaultLogger);

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLayer: Layer.Layer<
    Type,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Service
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { txtLogFilePath } = yield* Constants.Service;
      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(Logger.formatSimple, Logger.toFile(txtLogFilePath));
      return Type.liveFromLogger(logger);
    }),
  );

  /** Builds an implementation that sends the messages to a txt file */
  static txtLoggingLive: Layer.Layer<Type, PlatformError.PlatformError> = Layer.provide(
    Type.txtLoggingLayer,
    [NodeFileSystem.layer, Constants.Service.live],
  );

  /**
   * Builds an implementation that sends the messages to a txt file, or reverts to console logging
   * if the file can't be opened
   */
  static txtOrConsoleLoggingLive: Layer.Layer<Type> = Layer.catchCause(Type.txtLoggingLive, (c) =>
    Layer.unwrap(
      Effect.gen(function* () {
        yield* Effect.logWarning(
          `Following error happened while trying to log to txt file: ${Cause.pretty(c)}. Logging to console instead.`,
        );
        return Type.consoleLoggingLive;
      }),
    ),
  );

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLayer: Layer.Layer<
    Type,
    PlatformError.PlatformError,
    FileSystem.FileSystem | Constants.Service
  > = Layer.unwrap(
    Effect.gen(function* () {
      const { jsonLogFilePath } = yield* Constants.Service;
      // The Scope required by `Logger.toFile` is provided by `Layer.unwrap`. The batch is emptied when the `Layer` is disposed of.
      const logger = yield* pipe(Logger.formatJson, Logger.toFile(jsonLogFilePath));
      return Type.liveFromLogger(logger);
    }),
  );

  /** Builds an implementation that sends the messages to a json file */
  static jsonLoggingLive: Layer.Layer<Type, PlatformError.PlatformError> = Layer.provide(
    Type.jsonLoggingLayer,
    [NodeFileSystem.layer, Constants.Service.live],
  );

  /**
   * Builds an implementation that sends the messages to a json file, or reverts to console logging
   * if the file can't be opened
   */
  static jsonOrConsoleLoggingLive: Layer.Layer<Type> = Layer.catchCause(Type.jsonLoggingLive, (c) =>
    Layer.unwrap(
      Effect.gen(function* () {
        yield* Effect.logWarning(
          `Following error happened while trying to log to json file: ${Cause.pretty(c)}. Logging to console instead.`,
        );
        return Type.consoleLoggingLive;
      }),
    ),
  );
}
