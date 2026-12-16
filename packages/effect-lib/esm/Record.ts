/**
 * Extension to the `effect/Record` module providing unsafe field access and helpers for invoking
 * zero-argument methods reflectively. Although it's possible to build a record whose key is a
 * literal type, e.g. 'a' | 'b', this possibility should never be used: if you know what the keys
 * are, use the Struct type instead.
 *
 * ## Mental model
 *
 * - **`Type<K,A>`** is `Record.ReadonlyRecord<K, A>`, i.e. a plain JavaScript object used as a
 *   string-keyed map.
 * - The reflective helpers ({@link tryZeroParamFunction}, {@link tryZeroParamStringFunction}) are
 *   used by formatters like the `pretty-print` package to discover whether a value defines a custom
 *   string representation (`toString`, `toJSON`, …).
 *
 * ## Common tasks
 *
 * - **Unchecked access**: {@link unsafeGet}
 * - **Reflective invocation**: {@link tryZeroParamFunction}, {@link tryZeroParamStringFunction}
 *
 * ## Quickstart
 *
 * **Example** (Try invoking `toJSON` on a value)
 *
 * ```ts
 * import * as MRecord from '@parischap/effect-lib/MRecord';
 *
 * const date = new Date('2024-01-01T00:00:00Z') as any as Record<string | symbol, unknown>;
 * console.log(MRecord.tryZeroParamFunction({ functionName: 'toJSON' })(date));
 * // Some('2024-01-01T00:00:00.000Z')
 * ```
 */

import { flow, pipe } from 'effect';
import * as Function from 'effect/Function';
import * as Option from 'effect/Option';
import * as Predicate from 'effect/Predicate';
import type * as Record from 'effect/Record';

import type * as MTypes from './types/types.js';

import * as MFunction from './Function.js';
import * as MPredicate from './Predicate.js';

/**
 * Type on which this module's functions operate.
 *
 * @category Models
 */
export type Type<K extends string | symbol, A> = Record.ReadonlyRecord<K, A>;

export type {
  /**
   * Type alias
   *
   * @category Models
   */
  Type as Record,
};

/**
 * Returns the value at `key` in `self` without checking that the key exists.
 *
 * - Use only when the presence of `key` is guaranteed by construction.
 * - Returns `undefined` (typed as `A`) when `key` is missing.
 *
 * **Example** (Unchecked access)
 *
 * ```ts
 * import { pipe } from 'effect';
 * import * as MRecord from '@parischap/effect-lib/MRecord';
 *
 * console.log(pipe({ a: 1, b: 2 }, MRecord.unsafeGet('a'))); // 1
 * ```
 *
 * @category Utils
 */
export const unsafeGet =
  <K extends string | symbol>(key: NoInfer<K>) =>
  <A>(self: Type<K, A>): A =>
    self[key];

/**
 * Tries to invoke the zero-argument method named `functionName` on `self`.
 *
 * - Returns `Option.some(result)` when `self[functionName]` is a function declaring zero parameters
 *   and is not the same reference as `exception` (when `exception` is supplied).
 * - Returns `Option.none` when the property is missing, not a function, declares one or more
 *   parameters, or matches `exception`.
 * - The `exception` parameter is useful to skip an inherited default (e.g.
 *   `Object.prototype.toString` when probing for a custom `toString`).
 *
 * **Example** (Detect a custom `toString`)
 *
 * ```ts
 * import * as MRecord from '@parischap/effect-lib/MRecord';
 *
 * const tryCustomToString = MRecord.tryZeroParamFunction({
 *   functionName: 'toString',
 *   exception: Object.prototype.toString,
 * });
 *
 * console.log(tryCustomToString(new Date(0) as any as Record<string | symbol, unknown>)); // Some('Thu Jan 01 1970 ...')
 * console.log(tryCustomToString({ a: 1 })); // None
 * ```
 *
 * @category Utils
 */
export const tryZeroParamFunction =
  <K extends string | symbol>({
    functionName,
    exception,
  }: {
    readonly functionName: NoInfer<K>;
    readonly exception?: MTypes.AnyFunction;
  }) =>
  (self: Type<K, unknown>): Option.Option<unknown> => {
    const isNotException: Predicate.Predicate<MTypes.AnyFunction> =
      exception === undefined
        ? Function.constTrue
        : Predicate.not(MPredicate.strictEquals(exception));
    return pipe(
      self[functionName],
      Option.liftPredicate(MPredicate.isFunction),
      Option.filter(Predicate.and(isNotException, MPredicate.isNoArgFunction<unknown>)),
      Option.map(MFunction.applyAsThis(self)),
    );
  };

/**
 * Same as {@link tryZeroParamFunction} but additionally returns `Option.none` when the result is
 * not a `string`.
 *
 * - Use when probing for a string-producing method (e.g. `toString`, `toJSON` returning a string).
 *
 * **Example** (Custom string-producing method)
 *
 * ```ts
 * import * as MRecord from '@parischap/effect-lib/MRecord';
 *
 * const tryToJSON = MRecord.tryZeroParamStringFunction({ functionName: 'toJSON' });
 * console.log(tryToJSON(new Date('2024-01-01T00:00:00Z')));
 * // Some('2024-01-01T00:00:00.000Z')
 * ```
 *
 * @category Utils
 */
export const tryZeroParamStringFunction = <K extends string | symbol>(params: {
  readonly functionName: K;
  readonly exception?: MTypes.AnyFunction;
}): ((self: Type<K, unknown>) => Option.Option<string>) =>
  flow(tryZeroParamFunction(params), Option.filter(Predicate.isString));
