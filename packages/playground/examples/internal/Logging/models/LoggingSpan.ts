/** Extends the `DevToolsSchema.Span` type */
import { Array, Fiber, Option, pipe, Record, Schema, String } from 'effect';
import { DevToolsSchema } from 'effect/devtools';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/Logging/models/LoggingSpan/';

/**
 * Key used by the attribute that contains the `Fiber` in a `Span`
 *
 * @category Constants
 */
export const fiberKey = `${moduleTag}FiberKey`;

/**
 * Type of a LoggingSpan
 *
 * @category Models
 */
export type Type = DevToolsSchema.Span;

/** Returns true if a string starts with `effect.` */
const startsWithEffectKey = String.startsWith('effect.');

/**
 * Type-guard
 *
 * @category Guards
 */
export const has: (u: unknown) => u is Type = Schema.is(DevToolsSchema.Span);

/**
 * Returns the content of the `fiberKey` attribute key of `self`
 *
 * @category Destructors
 */
export const toFiber = (self: Type): Option.Option<Fiber.Fiber<unknown, unknown>> =>
  Option.liftPredicate(self.attributes.get(fiberKey), Fiber.isFiber);

/**
 * Returns the attributes of `self` which have not been added by `effect@` or by us
 *
 * @category Destructors
 */
export const toAnnotations = (self: Type): Record<string, unknown> =>
  pipe(
    self.attributes.entries(),
    Array.filter(([key]) => !startsWithEffectKey(key) && key !== fiberKey),
    Record.fromEntries,
  );

/**
 * Returns a copy of self without the `fiberKey` attribute
 *
 * @category Combinators
 */
export const clean = (self: Type): Type => {
  const { attributes, ...withoutAttributes } = self;
  return {
    ...withoutAttributes,
    attributes: new Map(
      pipe(
        attributes,
        Array.fromIterable,
        Array.filter(([_, key]) => key !== fiberKey),
      ),
    ),
  };
};

/**
 * Returns the logging message of `self`
 *
 * @category Destructors
 */
export const toLoggingMessage = (self: Type): string => {
  const spanStatus = self.status;
  return `${self.name}/${spanStatus._tag === 'Started' ? 'Start' : 'End'}`;
};

/**
 * Returns the logging timestamp of `self` in nanoseconds
 *
 * @category Destructors
 */

export const toNanoTimestamp = (self: Type): bigint => {
  const spanStatus = self.status;
  return spanStatus._tag === 'Started' ? spanStatus.startTime : spanStatus.endTime;
};
