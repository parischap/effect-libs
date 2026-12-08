/** This module implements an error that will stop the program */
import { Data, Effect } from 'effect';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/errors/ExitError/';

/**
 * Type of an `ExitError`
 *
 * @category Models
 */
export class Type extends Data.TaggedError(moduleTag)<{}> {
  static make({
    originalError,
    message,
  }: {
    readonly originalError: unknown;
    readonly message: string;
  }): Effect.Effect<never, Type> {
    return Effect.gen(function* () {
      yield* Effect.log(originalError);
      yield* Effect.log(`${message} : exiting program`);
      return yield* new Type();
    });
  }
  private constructor() {
    super();
  }
}

export const make = Type.make.bind(Type);
