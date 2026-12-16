import * as NodePath from '@effect/platform-node/NodePath';
import { pipe } from 'effect';
import * as Effect from 'effect/Effect';
import { Url } from 'effect/http';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';

import * as Constants from './Constants.js';

/**
 * Layer that loads precompiled `Schema`'s if they are provided. Otherwise, it enables JIT
 * compilation
 *
 * @category Layers
 */
export const layer = (entryModuleUrl: URL) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const { fromFileUrl, join, relative } = yield* Path.Path;
      const { compiledSchemasRelativePath } = yield* Constants.Constants;
      const entryModulePath = yield* pipe(entryModuleUrl, fromFileUrl);

      const currentModuleUrl = yield* pipe(import.meta.url, Url.fromString, Effect.fromResult);

      const currentModulePath = yield* pipe(currentModuleUrl, fromFileUrl);

      const compiledSchemasAbsolutePath = join(entryModulePath, compiledSchemasRelativePath);

      // Tries to load compiled `Schema`'s
      return yield* Effect.tryPromise(
        () =>
          // import always looks relatively to current module's URL
          import(relative(currentModulePath, compiledSchemasAbsolutePath)),
      ).pipe(
        Effect.catch(() =>
          Effect.gen(function* () {
            yield* Effect.log(
              `Error loading ${compiledSchemasAbsolutePath}: enabling JIT compilation`,
            );

            // Enable JIT Schema compilation
            yield* pipe(
              Effect.tryPromise(() => import('effect/schema/SchemaJITCompiler/enable')),
              Effect.catch(() =>
                Effect.logWarning(
                  "'effect/schema/SchemaJITCompiler/enable' could not be found: no Schema compilation",
                ),
              ),
            );
          }),
        ),
      );
    }),
  ).pipe(Layer.withSpan('Building schema compilation Layer'));

export const live = (entryModuleUrl: URL) =>
  Layer.provide(layer(entryModuleUrl), [NodePath.layer, Constants.Constants.live]).pipe(
    Layer.withSpan('Building schema compilation live Layer'),
  );
