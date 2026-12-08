import { NodePath } from '@effect/platform-node';
import { Effect, pipe, Path, Layer } from 'effect';
import { Url } from 'effect/http';

import * as ExitError from '../errors/ExitError.js';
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
      const { compiledSchemasRelativePath } = yield* Constants.Service;
      const entryModulePath = yield* pipe(
        entryModuleUrl,
        fromFileUrl,
        Effect.catchTag('BadArgument', (e) =>
          ExitError.make({
            originalError: e,
            message: "Error while converting 'entryModuleUrl' to path",
          }),
        ),
      );

      const currentModuleUrl = yield* pipe(
        import.meta.url,
        Url.fromString,
        Effect.fromResult,
        Effect.catchTag('IllegalArgumentError', (e) =>
          ExitError.make({
            originalError: e,
            message: `Error while creating URL from '${import.meta.url}'`,
          }),
        ),
      );

      const currentModulePath = yield* pipe(
        currentModuleUrl,
        fromFileUrl,
        Effect.catchTag('BadArgument', (e) =>
          ExitError.make({
            originalError: e,
            message: "Error while converting 'currentModuleUrl' to path",
          }),
        ),
      );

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
  Layer.provide(layer(entryModuleUrl), [NodePath.layer, Constants.Service.live]).pipe(
    Layer.withSpan('Building schema compilation live Layer'),
  );
