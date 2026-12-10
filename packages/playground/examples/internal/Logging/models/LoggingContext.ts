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
export class LoggingContext extends MData.Class {
  /** The Fiber in which the logging occured */
  readonly fiber: Fiber.Fiber<unknown, unknown>;
  /** The LogLevel at which the logging was sent */
  readonly logLevel: LogLevel.LogLevel;
  /** The logged cause */
  readonly cause: Cause.Cause<unknown>;

  /** Class constructor */
  constructor(params: MTypes.Data<LoggingContext>) {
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
