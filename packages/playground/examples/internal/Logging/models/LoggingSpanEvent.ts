/** Extends the `DevToolsSchema.SpanEvent` type */
import { Option, pipe, Record, Schema, String, Struct } from 'effect';
import { DevToolsSchema } from 'effect/devtools';

import * as LoggingContext from './LoggingContext.js';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/models/LoggingSpanEvent/';

/**
 * Key used by the attribute that contains the `LoggingContext` in a `SpanEvent`
 *
 * @category Constants
 */
export const loggingContextKey = `${moduleTag}LoggingContextKey`;

/** Returns true if a string starts with `effect.` */
const startsWithEffectKey = String.startsWith('effect.');

/**
 * Type of a LoggingSpan
 *
 * @category Models
 */
export type LoggingSpanEvent = DevToolsSchema.SpanEvent;

/**
 * Type-guard
 *
 * @category Guards
 */
export const has: (u: unknown) => u is LoggingSpanEvent = Schema.is(DevToolsSchema.SpanEvent);

/**
 * Returns the attributes of `self`
 *
 * @category Destructors
 */
export const toOptionalAttributes = (
  self: LoggingSpanEvent,
): Option.Option<Record<string, unknown>> =>
  pipe(self, Struct.get('attributes'), Option.fromUndefinedOr);

/**
 * Returns the `loggingContext` of `self`
 *
 * @category Destructors
 */
export const toLoggingContext = (
  self: LoggingSpanEvent,
): Option.Option<LoggingContext.LoggingContext> =>
  pipe(
    self,
    toOptionalAttributes,
    Option.flatMap(Record.get(loggingContextKey)),
    Option.filter(
      (u): u is LoggingContext.LoggingContext => u instanceof LoggingContext.LoggingContext,
    ),
  );

/**
 * Returns the attributes of `self` which have not been added by `effect@` or by us
 *
 * @category Destructors
 */
export const toAnnotations = (self: LoggingSpanEvent): Record<string, unknown> =>
  pipe(
    self,
    toOptionalAttributes,
    Option.map(Record.filter((_, key) => !startsWithEffectKey(key) && key !== loggingContextKey)),
    Option.getOrElse(() => Record.empty()),
  );

/**
 * Returns a copy of self with a new `name` obtained from applying `f` to old `name` and
 * 'effect.logLevel' set to 'WARN'
 *
 * @category Combinators
 */
export const toWarning =
  (f: (name: string) => string) =>
  (self: LoggingSpanEvent): LoggingSpanEvent => ({
    ...self,
    name: f(self.name),
    attributes: { ...self.attributes, 'effect.logLevel': 'WARN' },
  });

/**
 * Returns a copy of self without the `loggingContextKey` attribute
 *
 * @category Combinators
 */
export const clean = (self: LoggingSpanEvent): LoggingSpanEvent => {
  const { attributes, ...withoutAttributes } = self;
  if (attributes === undefined) return self;
  return {
    ...withoutAttributes,
    attributes: Record.filter(attributes, (_, key) => key !== loggingContextKey),
  };
};

/**
 * Returns the logging timestamp of `self` in nanoseconds
 *
 * @category Destructors
 */

export const toNanoTimestamp: (self: LoggingSpanEvent) => bigint = Struct.get('startTime');
