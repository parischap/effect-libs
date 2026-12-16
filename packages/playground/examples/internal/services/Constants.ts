import * as NodePath from '@effect/platform-node/NodePath';
import { pipe } from 'effect';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Path from 'effect/Path';
import { UserDirectories } from 'effect/persistence';
import * as Schedule from 'effect/Schedule';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/services/Constants/';

const progName = 'foo';

/** Policy used to retry failing Effect's */
const retryPolicy: Effect.Retry.Options<unknown> = {
  schedule: Schedule.exponential('100 millis'),
  times: 6,
};

/**
 * Constants' service
 *
 * @category Services
 */
export class Constants extends Context.Service<
  Constants,
  {
    /** Path to the compiled `Schema`'s, expressed relatively to the entry module */
    readonly compiledSchemasRelativePath: string;
    /** Path to the JSON log file */
    readonly jsonLogFilePath: string;
    /** Name of the program being executed */
    readonly progName: string;
    /** Policy used to retry failing Effect's */
    readonly retryPolicy: Effect.Retry.Options<unknown>;
    /** Path to the configuration file */
    readonly settingsPath: string;
    /** Path to the txt log file */
    readonly txtLogFilePath: string;
  }
>()(moduleTag) {
  /**
   * Constants' Layer. Don't handle `PlatformError`: something very wrong is happening, program
   * should crash
   */
  static readonly layer = Layer.effect(
    this,
    Effect.gen(function* () {
      const { config, state } = yield* UserDirectories.UserDirectories;
      const { join } = yield* Path.Path;

      const configPath = yield* pipe(progName, config, Effect.retry(retryPolicy));
      const statePath = yield* pipe(progName, state, Effect.retry(retryPolicy));

      return {
        compiledSchemasRelativePath: './schema-aot.js',
        jsonLogFilePath: join(statePath, 'logs.json'),
        progName,
        retryPolicy,
        settingsPath: join(configPath, 'settings.env'),
        txtLogFilePath: join(statePath, 'logsxt'),
      };
    }),
  ).pipe(Layer.withSpan("Building constants' Layer"));

  /** Runnable constants' layer */
  static readonly live = Layer.provide(this.layer, [NodePath.layer, UserDirectories.layer]).pipe(
    Layer.withSpan("Building constants' live Layer"),
  );

  /** `Layer` to use in tests. Values must not change so tests are reproducible */
  static readonly test = Layer.succeed(this, {
    // Not used in tests
    compiledSchemasRelativePath: '',
    // Not used in tests
    jsonLogFilePath: '',
    progName,
    retryPolicy,
    // Not used in tests
    settingsPath: '',
    // Not used in tests
    txtLogFilePath: '',
  }).pipe(Layer.withSpan("Building constants' test Layer"));
}
