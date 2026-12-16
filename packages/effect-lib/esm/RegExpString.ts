/**
 * Composable regular-expression patterns expressed as plain strings.
 *
 * ## Mental model
 *
 * - Patterns are produced as `string`'s and combined as `string`'s. The final pattern is fed to the
 *   `RegExp` constructor by callers (or by helpers in {@link "./RegExp.js" | MRegExp}).
 * - Combinators ({@link zeroOrMore}, {@link oneOrMore}, {@link either}, …) wrap their argument in a
 *   non-capturing group `(?:…)` so they remain composable without affecting capture indices.
 * - Pre-built instances cover the common building blocks (digits, sign, separators, line breaks) and
 *   a few full patterns ({@link semVer}, {@link email}, {@link base10Number}).
 *
 * ## Common tasks
 *
 * - **Quantifiers**: {@link zeroOrMore}, {@link oneOrMore}, {@link repeatBetween}, {@link optional}
 * - **Composition**: {@link either}, {@link anyCharIn}, {@link charNotIn}
 * - **Anchors / lookarounds**: {@link makeLine}, {@link atStart}, {@link atEnd},
 *   {@link positiveLookAhead}, {@link negativeLookAhead}
 * - **Capturing**: {@link capture}, {@link optionalCapture}
 * - **Numbers**: {@link unsignedBase10Int}, {@link unsignedNonNullBase10Int}, {@link base10Number},
 *   {@link binaryInt}, {@link octalInt}, {@link hexaInt}
 * - **Pre-built**: {@link semVer}, {@link email}, {@link lineBreak}, {@link universalPathSep}
 *
 * ## Quickstart
 *
 * **Example** (Compose a pattern)
 *
 * ```ts
 * import { pipe } from 'effect';
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * const pattern = pipe(MRegExpString.digit, MRegExpString.oneOrMore, MRegExpString.makeLine);
 * console.log(new RegExp(pattern).test('12345')); // true
 * console.log(new RegExp(pattern).test('12a45')); // false
 * ```
 */

import { pipe } from 'effect';
import * as Array from 'effect/Array';
import * as Function from 'effect/Function';
import * as RegExp from 'effect/RegExp';
import * as String from 'effect/String';

import type * as MRegExp from './RegExp.js';
import type * as MTypes from './types/types.js';

import * as MArray from './Array.js';

/**
 * Type on which this module's functions operate. The string must be a meaningful regular expression
 * string
 *
 * @category Models
 */
export type Type = string;

export type {
  /**
   * Type alias
   *
   * @category Models
   */
  Type as RegExpString,
};

/**
 * Size of a group of digits separated by a thousand separator (e.g. `1,234,567`).
 *
 * @category Constants
 */
export const DIGIT_GROUP_SIZE = 3;

/**
 * Returns the source pattern of `self` as a `Type`.
 *
 * @category Constructors
 */
export const fromRegExp = (self: MRegExp.Type): Type => self.source;

/**
 * Wraps `self` so it may appear zero or more times, using a non-capturing group.
 *
 * **Example**
 *
 * ```ts
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * console.log(MRegExpString.zeroOrMore('a')); // '(?:a)*'
 * ```
 *
 * @category Utils
 */
export const zeroOrMore = (self: Type): Type => `(?:${self})*`;

/**
 * Wraps `self` so it may appear one or more times, using a non-capturing group.
 *
 * @category Utils
 */
export const oneOrMore = (self: Type): Type => `(?:${self})+`;

/**
 * Wraps `self` so it may appear between `low` and `high` times.
 *
 * - `low` must be a non-negative integer with `low <= high`.
 * - `high` must be a strictly positive integer or `+Infinity`; `+Infinity` is rendered as an
 *   open-ended quantifier `{low,}`.
 *
 * **Example**
 *
 * ```ts
 * import { pipe } from 'effect';
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * console.log(pipe('a', MRegExpString.repeatBetween(2, 4))); // '(?:a){2,4}'
 * console.log(pipe('a', MRegExpString.repeatBetween(2, Infinity))); // '(?:a){2,}'
 * ```
 *
 * @category Utils
 */
export const repeatBetween =
  (low: number, high: number) =>
  (self: Type): Type =>
    `(?:${self}){${low.toString()},${high === Infinity ? '' : high.toString()}}`;

/**
 * Wraps `self` so it is optional, using a non-capturing group.
 *
 * @category Utils
 */
export const optional = (self: Type): Type => `(?:${self})?`;

/**
 * Returns a pattern matching any one of `args` (alternation).
 *
 * - Empty strings in `args` are dropped.
 * - For a single non-empty argument, returns it verbatim (no group is added).
 * - For two or more, joins with `|` inside a non-capturing group.
 *
 * **Example**
 *
 * ```ts
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * console.log(MRegExpString.either('foo', 'bar', 'baz')); // '(?:foo|bar|baz)'
 * ```
 *
 * @category Utils
 */
export const either = (...args: ReadonlyArray<Type>): Type =>
  pipe(
    args,
    Array.filter(String.isNonEmpty),
    MArray.match012({
      onEmpty: () => '',
      onSingleton: Function.identity,
      onOverTwo: (args) => `(?:${args.join('|')})`,
    }),
  );

/**
 * Returns a pattern matching any one of the supplied characters as a character class.
 *
 * - For an empty input returns the empty string.
 * - For a single argument returns it verbatim (no class is added).
 * - For two or more, builds `[abc…]`.
 *
 * **Example**
 *
 * ```ts
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * console.log(MRegExpString.anyCharIn(['a', 'b', 'c'])); // '[abc]'
 * ```
 *
 * @category Utils
 */
export const anyCharIn = (args: ReadonlyArray<string>): Type =>
  pipe(
    args,
    MArray.match012({
      onEmpty: () => '',
      onSingleton: Function.identity,
      onOverTwo: (args) => `[${args.join('')}]`,
    }),
  );

/**
 * Returns a pattern matching any character not in the supplied set, as a negated character class
 * `[^abc…]`.
 *
 * @category Utils
 */
export const charNotIn = (args: MTypes.ReadonlyOverOne<string>): Type => `[^${args.join('')}]`;

/**
 * Wraps `self` between `^` and `$` so it must span an entire line.
 *
 * @category Utils
 */
export const makeLine = (self: Type): Type => `^${self}$`;

/**
 * Anchors `self` to the end of a line by appending `$`.
 *
 * @category Utils
 */
export const atEnd = (self: Type): Type => `${self}$`;

/**
 * Anchors `self` to the start of a line by prepending `^`.
 *
 * @category Utils
 */
export const atStart = (self: Type): Type => `^${self}`;

/**
 * Wraps `self` in a negative lookahead `(?!…)`.
 *
 * @category Utils
 */
export const negativeLookAhead = (self: Type): Type => `(?!${self})`;

/**
 * Wraps `self` in a positive lookahead `(?=…)`.
 *
 * @category Utils
 */
export const positiveLookAhead = (self: Type): Type => `(?=${self})`;

/**
 * Wraps `self` in a named capture group `(?<name>…)`.
 *
 * **Example**
 *
 * ```ts
 * import { pipe } from 'effect';
 * import * as MRegExpString from '@parischap/effect-lib/MRegExpString';
 *
 * console.log(pipe(MRegExpString.digit, MRegExpString.capture('d'))); // '(?<d>\\d)'
 * ```
 *
 * @category Utils
 */
export const capture =
  (name: string) =>
  (self: Type): Type =>
    `(?<${name}>${self})`;

/**
 * Combines {@link capture} and {@link optional}: wraps `self` in a named capture group followed by
 * `?`.
 *
 * @category Utils
 */
export const optionalCapture =
  (name: string) =>
  (self: Type): Type =>
    `${capture(name)(self)}?`;

/**
 * A regular expression string representing any character but a lineBreak
 *
 * @category Instances
 */
export const anyCharButLineBreak: Type = '.';

/**
 * A regular expression string representing anything but a dot
 *
 * @category Instances
 */
export const anythingButDot: Type = charNotIn(['.']);

const backslashString = '\\';

/**
 * A regular expression string representing a backslashString
 *
 * @category Instances
 */
export const backslash: Type = backslashString + backslashString;

/**
 * A regular expression string representing a slash
 *
 * @category Instances
 */
export const slash: Type = backslashString + '/';

/**
 * A path separator regular expression string to split all possible paths
 *
 * @category Instances
 */
export const universalPathSep: Type = anyCharIn([slash, backslash]);

/**
 * A regular expression string representing a dollar sign
 *
 * @category Instances
 */
export const dollar: Type = backslashString + '$';

/**
 * A regular expression string representing a plus sign
 *
 * @category Instances
 */
export const plus: Type = backslashString + '+';

/**
 * A regular expression string representing a minus sign
 *
 * @category Instances
 */
export const minus: Type = '-';

/**
 * A regular expression string representing a plus or a minus sign
 *
 * @category Instances
 */
export const sign: Type = either(plus, minus);

/**
 * A regular expression string representing a star
 *
 * @category Instances
 */
export const star: Type = backslashString + '*';

/**
 * A regular expression string representing a dot
 *
 * @category Instances
 */
export const dot: Type = backslashString + '.';

/**
 * A regular expression string representing the arrowbase
 *
 * @category Instances
 */
export const arrowbase: Type = '@';

/**
 * A regular expression string representing a tab
 *
 * @category Instances
 */
export const tab: Type = backslashString + 't';

/**
 * A regular expression string representing a space
 *
 * @category Instances
 */
export const space: Type = backslashString + 's';

/**
 * A regular expression string representing a non-space character.
 *
 * @category Instances
 */
export const nonSpace: Type = backslashString + 'S';

/**
 * A regular expression string representing any character
 *
 * @category Instances
 */
export const anyChar: Type = anyCharIn([space, nonSpace]);

/**
 * A regular expression string representing zero or more spaces
 *
 * @category Instances
 */
export const spaces: Type = zeroOrMore(space);

/**
 * A regular expression string representing a digit
 *
 * @category Instances
 */
export const digit: Type = backslashString + 'd';

/**
 * A regular expression string representing a strictly positive digit
 *
 * @category Instances
 */
export const nonZeroDigit: Type = '[1-9]';

// A regular expression string representing a group of `DIGIT_GROUP_SIZE` digits.
const digitGroup: string = repeatBetween(DIGIT_GROUP_SIZE, DIGIT_GROUP_SIZE)(digit);
// A regular expression representing an unsigned non-null integer in base 10 to (10^(n+1))-1 without thousand separator
const unsignedNonNullIntNPlusOneDigits = (n: number) => nonZeroDigit + repeatBetween(0, n)(digit);
// A regular expression representing an unsigned non-null integer in base 10 without thousand separator
const unsignedNonNullInt = unsignedNonNullIntNPlusOneDigits(Infinity);
// A regular expression representing an unsigned non-null integer in base 10 to 999 without thousand separator
const unsignedNonNullIntTo999 = unsignedNonNullIntNPlusOneDigits(2);
// A regular expression representing an unsigned integer in base 10 without thousand separator
const unsignedInt = either('0', nonZeroDigit + zeroOrMore(digit));

/**
 * Returns a regular expression string representing an unsigned non-null integer in base 10 using
 * `thousandSeparator` as thousand separator. Pass an empty string for no thousand separator.
 *
 * @category Instances
 */
export const unsignedNonNullBase10Int = (thousandSeparator: string): Type =>
  thousandSeparator.length === 0
    ? unsignedNonNullInt
    : unsignedNonNullIntTo999 + zeroOrMore(RegExp.escape(thousandSeparator) + digitGroup);

/**
 * Returns a regular expression string representing an unsigned integer in base 10 using
 * `thousandSeparator` as thousand separator. Pass an empty string for no thousand separator.
 *
 * @category Instances
 */
export const unsignedBase10Int = (thousandSeparator: string): Type =>
  either('0', unsignedNonNullBase10Int(thousandSeparator));

// Regular expression string representing a captured optional sign
const signPart = pipe(sign, capture('signPart'), optional);
// Regular expression string representing the captured exponent of a number
const exponentPart = pipe(
  sign,
  optional,
  String.concat(unsignedBase10Int('')),
  capture('exponentPart'),
);
// Regular expression string representing the captured fractional part of a floating-point number
const fractionalPart = repeatBetween(0, Infinity)(digit);

/**
 * Returns a regular expression string representing a left-padded number in base 10 using
 * `thousandSeparator` as thousand separator, `fractionalSeparator` as fractional separator and
 * `eNotationChars` as possible characters for scientific notation.
 *
 * - `thousandSeparator`: Usually a string made of at most one character but not mandatory. Should be
 *   different from `fractionalSeparator`. Will not throw otherwise but unexpected results might
 *   occur. Use '' for no thousand separator.
 * - `fractionalSeparator`: usually a one-character string but not mandatory (e.g. '.'). Should not be
 *   an empty string and be different from `thousandSeparator`. Will not throw otherwise but
 *   unexpected results might occur.
 * - `eNotationChars`: array of possible chracters that can be used to represent an exponent (e.g.
 *   value: ['E', 'e']).
 * - `fillChar`: usually a one-character string but not mandatory (e.g. ' '). If not an empty string,
 *   zero or more fillChar's are tolerated between the sign and the number (or at the start of the
 *   number if it is unsigned). Beware if you use a digit as fillChar (e.g. you use '0' as
 *   `fillChar` and try to parse '0000')
 *
 * @category Instances
 */
export const base10Number = ({
  thousandSeparator,
  fractionalSeparator,
  eNotationChars,
  fillChar,
}: {
  readonly thousandSeparator: string;
  readonly fractionalSeparator: string;
  readonly eNotationChars: ReadonlyArray<string>;
  readonly fillChar: string;
}): Type =>
  signPart +
  capture('padding')(fillChar.length === 0 ? '' : zeroOrMore(fillChar)) +
  pipe(thousandSeparator, unsignedBase10Int, optionalCapture('mantissaIntegerPart')) +
  pipe(
    fractionalSeparator,
    RegExp.escape,
    String.concat(capture('mantissaFractionalPart')(fractionalPart)),
    optional,
  ) +
  pipe(eNotationChars, Array.map(RegExp.escape), anyCharIn, String.concat(exponentPart), optional);

/**
 * A regular expression string representing an integer in base 2.
 *
 * @category Instances
 */
export const binaryInt: Type = oneOrMore('[0-1]');

/**
 * A regular expression string representing an integer in base 8.
 *
 * @category Instances
 */
export const octalInt: Type = oneOrMore('[0-7]');

/**
 * A regular expression string representing an integer in base 16.
 *
 * @category Instances
 */
export const hexaInt: Type = oneOrMore('[0-9A-Fa-f]');

/**
 * A regular expression string representing a letter
 *
 * @category Instances
 */
export const letter: Type = '[A-Za-z]';

/**
 * A regular expression string representing a lowercase letter
 *
 * @category Instances
 */
export const lowerCaseLetter: Type = '[a-z]';

/**
 * A regular expression string representing an uppercase letter
 *
 * @category Instances
 */
export const upperCaseLetter: Type = '[A-Z]';

/**
 * A regular expression string representing a lowercase letter or a digit.
 *
 * @category Instances
 */
export const lowerCaseLetterOrDigit: Type = '[a-z0-9]';

/**
 * A regular expression string representing a word letter
 *
 * @category Instances
 */
export const anyWordLetter: Type = backslashString + 'w';

/**
 * A regular expression string representing a word
 *
 * @category Instances
 */
export const anyWord: Type = oneOrMore(anyWordLetter);

/**
 * A regular expression string representing a carriage return
 *
 * @category Instances
 */
export const CR: Type = backslashString + 'r';

/**
 * A regular expression string representing a line-feed
 *
 * @category Instances
 */
export const LF: Type = backslashString + 'n';

/**
 * A regular expression string representing a linebreak in Windows, Unix and Mac Os
 *
 * @category Instances
 */
export const lineBreak: Type = either(CR + LF, CR, LF);

/**
 * A regular expression string representing a simplified SemVer. See https://semver.org/ for a more
 * accurate version
 *
 * @category Instances
 */
export const semVer: Type = `${unsignedInt}${dot}${unsignedInt}${dot}${unsignedInt}`;

const emailNamePart = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const emailNumberPart = '5[0-5]|[0-4]';
const lowerCaseLettersOrDigitsOrMinus = '[a-z0-9-]*';

/**
 * A regular expression string representing an email - Imported from
 * https://stackoverflow.com/questions/201323/how-can-i-validate-an-email-address-using-a-regular-expression
 *
 * @category Instances
 */
export const email: Type = String.String
  .raw`(?:${emailNamePart}(?:\.${emailNamePart})*|"(?:[\u0001-\u0008\u000B\u000C\u000E-\u001F\u0021\u0023-\u005B\u005D-\u007F]|\\[\u0001-\u0009\u000B\u000C\u000E-\u007F])*")@(?:(?:${lowerCaseLetterOrDigit}(?:${lowerCaseLettersOrDigitsOrMinus}${lowerCaseLetterOrDigit})?\.)+${lowerCaseLetterOrDigit}(?:${lowerCaseLettersOrDigitsOrMinus}${lowerCaseLetterOrDigit})?|\[(?:(?:(?:2(?:${emailNumberPart}${digit})|1${digit}${digit}|${nonZeroDigit}?${digit}))\.){3}(?:(?:2(?:${emailNumberPart}${digit})|1${digit}${digit}|${nonZeroDigit}?${digit})|${lowerCaseLettersOrDigitsOrMinus}${lowerCaseLetterOrDigit}:(?:[\u0001-\u0008\u000B\u000C\u000E-\u001F\u0021-\u005A\u0053-\u007F]|\\[\u0001-\u0009\u000B\u000C\u000E-\u007F])+)\])`;
