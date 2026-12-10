/**
 * Queue service used to store logs and traces before sending them to the chosen backend. Cannot use
 * tracing or logging because built before those services are available
 */

import type { Cause } from 'effect';
import { Context, Layer, Queue, Effect, Stream } from 'effect';

import type * as LoggingSpan from '../models/LoggingSpan.js';
import type * as LoggingSpanEvent from '../models/LoggingSpanEvent.js';

export type LoggingMessage = LoggingSpan.LoggingSpan | LoggingSpanEvent.LoggingSpanEvent;

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/services/LoggingQueue/';

/**
 * A LoggingQueue
 *
 * @category Services
 */
export class LoggingQueue extends Context.Service<
  LoggingQueue,
  {
    /** Adds a message to the logging Queue */
    readonly addToLoggingQueueUnsafe: (message: LoggingMessage) => void;
    /** Returns a Stream from which to read the messages from the logging Queue */
    readonly loggingMessageStream: Stream.Stream<LoggingMessage>;
    /** Closes the logging Queue: it will not accept new messages */
    readonly closeLoggingQueue: Effect.Effect<void>;
  }
>()(moduleTag) {
  static live = Layer.effect(
    LoggingQueue,
    Effect.gen(function* () {
      // Queue used to buffer logs and traces
      const loggingQueue = yield* Queue.unbounded<LoggingMessage, Cause.Done>();
      const loggingMessageStream = Stream.fromQueue(loggingQueue);
      return {
        addToLoggingQueueUnsafe: (message) => {
          if (!Queue.offerUnsafe(loggingQueue, message))
            console.error(
              `Following message could not be logged because logging queue was closing: ${message.name}`,
            );
        },
        loggingMessageStream,
        closeLoggingQueue: Queue.end(loggingQueue),
      };
    }),
  );
}
