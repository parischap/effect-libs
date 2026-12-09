/**
 * `Layer` that provides all logging and tracing `Layer`'s to build a complete logging hub that
 * works in the followin manner:
 *
 * - At program start:
 *
 *   - The tracing and logging level is set to `Debug` and all traces and logs are taken into account.
 *   - The default `Logger` is removed, the default `tracerLogger` and `Tracer` are replaced so that
 *     logs and traces are sent to a `LoggingQueue`.
 *   - A daemon service is started but it does nothing until its `start` method is called.
 *
 * - After reading the configuration file that sets 
 * That buffers logs and traces until its `start` method is called. It then sends them to the chosen
 * backend (allows starting logging and tracing before the configuration file is read). The start
 * method allows choosing the backend (`loggingMode`) and the minimal log level (`minLogLevel`). If
 * the program fails before `start` is called, everything that has been buffered is logged to the
 * console at level `All` when the Layer is released.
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

import { Context, Layer, References, Tracer, pipe } from 'effect';

import * as LoggingDaemon from './LoggingDaemon.js';
import * as LoggingInterface from './LoggingInterface.js';
import * as ToQueueTracer from './ToQueueTracer.js';
import * as TracerLogger from './TracerLogger.js';

/**
 * Service Layer
 *
 * @category Layers
 */
export const layer = Layer.mergeAll(
  // Set logging and tracing parameters. No need to activate tracing, it is by default
  Layer.succeedContext(
    pipe(
      Context.make(References.MinimumLogLevel, 'All'),
      Context.add(Tracer.MinimumTraceLevel, 'All'),
      Context.add(References.CurrentLogLevel, LoggingInterface.defaultLogLevel),
      Context.add(Tracer.CurrentTraceLevel, LoggingInterface.defaultLogLevel),
    ),
  ).pipe(Layer.withSpan('Setting initial logging and tracing parameters')),
  // Start the logging daemon, provide the start method
  LoggingDaemon.Type.live,
).pipe(Layer.withSpan('Building logging hub Layer'));

/**
 * Service live Layer
 *
 * @category Layers
 */
export const live =
  // Do it in two distinct steps so the TracerLogger can use traces
  pipe(
    layer,
    // Provide our `TracerLogger`
    Layer.provideMerge(TracerLogger.live),
    // Provide our `ToQueueTracer`
    Layer.provideMerge(ToQueueTracer.live),
  );
