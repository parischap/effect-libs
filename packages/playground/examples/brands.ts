import { Brand, Schema } from 'effect';

import { MRegExp } from '@parischap/effect-lib';

export const moduleTag = '@parischap/my-app/Brands/';

// UserId is a branded type without validation
export const UserId = Schema.FiniteFromString.pipe(Schema.brand(`${moduleTag}UserId`));

export type UserId = typeof UserId.Type;

export type UserEmail = string & Brand.Brand<`${typeof moduleTag}UserEmail`>;

// UserEmail is a branded type with validation
export const UserEmail = Schema.String.pipe(
  Schema.fromBrand(
    `${moduleTag}UserEmail`,
    Brand.make<UserEmail>(
      (s) =>
        // Validation to ensure the value is an email, with an error message if not
        MRegExp.email.test(s) || `Expected ${s} to be an email`,
    ),
  ),
);
