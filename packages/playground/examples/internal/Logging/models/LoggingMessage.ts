/**
 * Module that represents a message sent to a logging or tracing backend. It uses
 * `DevToolsSchema.Span `and `DevToolsSchema.SpanEvent` which it slightly enriches
 */

import { Array, BigInt, HashSet, LogLevel, Option, String } from 'effect';
import { Cause, Fiber, pipe, Record, Result, Schema } from 'effect';
import { DevToolsSchema } from 'effect/devtools';

import { MMatch, MString } from '@parischap/effect-lib';

/**
 * Module tag.
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/models/LoggingMessage/';

/**
 * Key of the attribute that holds the `Fiber` in which a message was emitted
 *
 * @category Constants
 */
export const fiberKey = `${moduleTag}fiber`;

/**
 * Key of the attribute that holds the `LogLevel` of a message *
 *
 * @category Constants
 */
export const logLevelKey = `${moduleTag}logLevel`;

/**
 * Key of the attribute that holds the `Cause` of a message *
 *
 * @category Constants
 */
export const causeKey = `${moduleTag}cause`;

const logLevels: HashSet.HashSet<string> = HashSet.fromIterable(LogLevel.values);

/** Type guard that returns true if `u` is a `LogLevel` */
const isLogLevel = (u: string): u is LogLevel.LogLevel => HashSet.has(u)(logLevels);

/** Returns true if a string starts with the `moduleTag` */
const startsWithModuleTag = String.startsWith(moduleTag);

/**
 * Message sent by the `Tracer` and the `Logger`: a snapshot of a span or an event of a span
 *
 * @category Models
 */
export type Type = DevToolsSchema.Span | DevToolsSchema.SpanEvent;

/**
 * Type-guard for a Span
 *
 * @category Type-guards
 */
export const isSpan = Schema.is(DevToolsSchema.Span);

/**
 * Type-guard for a SpanEvent
 *
 * *
 *
 * @category Type-guards
 */
export const isSpanEvent = Schema.is(DevToolsSchema.SpanEvent);

/**
 * Decodes a Message, retrieving in particular the diverse elements stored as attributes
 *
 * @category Destructors
 */
export const decode = (
  self: Type,
): {
  readonly validatedFiber: Result.Result<Fiber.Fiber<unknown, unknown>, string>;
  readonly validatedLogLevel: Result.Result<LogLevel.LogLevel, string>;
  readonly validatedCause: Result.Result<Cause.Cause<unknown>, string>;
  readonly text: string;
  readonly attributes: Record<string, unknown>;
  readonly validatedTimestamp: Result.Result<number, string>;
} => {
  const { fiber, logLevel, cause, text, attributes, nanoTimestamp } = pipe(
    self,
    MMatch.make,
    MMatch.when(isSpan, (span) => {
      const { attributes } = span;
      return {
        fiber: attributes.get(fiberKey),
        logLevel: attributes.get(logLevelKey),
        cause: attributes.get(causeKey),
        text: `${span.name}/${span.status._tag === 'Started' ? 'Start' : 'End'}`,
        attributes: Record.fromEntries(attributes),
        nanoTimestamp: span.status._tag === 'Started' ? span.status.startTime : span.status.endTime,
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

  const validatedLogLevel =
    String.isString(logLevel) && isLogLevel(logLevel)
      ? Result.succeed(logLevel)
      : Result.fail(`Tried to log with invalid 'LogLevel': ${MString.fromUnknown(logLevel)}`);

  const validatedFiber = Fiber.isFiber(fiber)
    ? Result.succeed(fiber)
    : Result.fail(`Tried to log from inconsistent 'Fiber': ${MString.fromUnknown(fiber)}`);

  const validatedCause = Cause.isCause(cause)
    ? Result.succeed(cause)
    : Result.fail(`Tried to log with inconsistent 'Cause': ${MString.fromUnknown(cause)}`);

  const validatedTimestamp = pipe(
    nanoTimestamp,
    BigInt.divideUnsafe(1_000_000n),
    BigInt.toNumber,
    Result.fromOption(
      () =>
        `Tried to log with inconsistent timestamp: ${MString.fromNonNullablePrimitive(nanoTimestamp)}`,
    ),
  );

  return {
    validatedFiber,
    validatedLogLevel,
    validatedCause,
    text,
    attributes,
    validatedTimestamp,
  };
};

/**
 * Removes our attributes which can't be serialized and are not needed by DevToolsServcer
 *
 * @category Combinators
 */
export const clean = (self: Type): Type =>
  pipe(
    self,
    MMatch.make,
    MMatch.when(isSpan, (span) => {
      const { attributes } = span;
      return {
        // oxlint-disable-next-line typescript/no-misused-spread
        ...span,
        attributes: pipe(
          attributes,
          Array.fromIterable,
          Array.filter(([key]) => !startsWithModuleTag(key)),
          (arr) => new Map(arr),
        ),
      };
    }),
    MMatch.when(isSpanEvent, (spanEvent) => {
      const { attributes } = spanEvent;
      return {
        ...spanEvent,
        attributes: pipe(
          attributes,
          Option.fromUndefinedOr,
          Option.map(Record.filter((_, key) => !startsWithModuleTag(key))),
          Option.getOrUndefined,
        ),
      };
    }),
    MMatch.exhaustive,
  );
