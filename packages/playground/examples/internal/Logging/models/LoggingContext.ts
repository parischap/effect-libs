import type { Cause, Fiber, LogLevel } from 'effect';

import { MData, type MTypes } from '@parischap/effect-lib';

export const moduleTag = '@parischap/my-app/internal/Logging/models/LoggingContext/';
const TypeId: unique symbol = Symbol.for(moduleTag) as TypeId;
type TypeId = typeof TypeId;

/**
 * Type of a LoggingContext
 *
 * @category Models
 */
export class Type extends MData.Class {
  /** The Fiber in which the logging or tracing occured */
  readonly fiber: Fiber.Fiber<unknown, unknown>;
  /** The Fiber in which the logging or tracing occured */
  readonly logLevel: LogLevel.LogLevel;
  /** The logged cause. Cause.Empty for a trace */
  readonly cause: Cause.Cause<unknown>;

  /** Class constructor */
  constructor(params: MTypes.Data<Type>) {
    super();
    // Initialize fields
    this.fiber = params.fiber;
    this.logLevel = params.logLevel;
    this.cause = params.cause;
  }

  /** Returns the `id` of `this` */
  [MData.idSymbol](): string {
    return moduleTag;
  }

  /** TypeMarker of the class */
  protected get [TypeId](): TypeId {
    return TypeId;
  }
}
