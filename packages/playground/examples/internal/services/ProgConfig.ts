import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import { pipe } from 'effect';
import * as Config from 'effect/Config';
import * as ConfigProvider from 'effect/ConfigProvider';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Layer from 'effect/Layer';
import * as Redacted from 'effect/Redacted';

import * as Constants from './Constants.js';

/**
 * Module tag
 *
 * @category Module markers
 */
export const moduleTag = '@parischap/my-app/internal/services/ProgConfig/';

/** Available logging modes */
const loggingMode = Config.Literals(
  ['ConsoleLogging', 'TxtLogging', 'JsonLogging', 'DevTools'],
  'LOGGING_MODE',
);

/**
 * Possible LoggingMode values
 *
 * @category Models
 */
export type LoggingMode = Config.Success<typeof loggingMode>;

/** Description of the program configuration */
const configDescription = Config.all({
  /** Maximal number of `Fiber`'s allowed to run concurrently in one operation */
  maxConcurrencyNumber: Config.Finite('MAX_CONCURRENCY_NUMBER').pipe(Config.withDefault(10)),

  /**
   * Minimum log level, under which `Effect.log*` is a no-op. Use `None` to completely deactivate
   * logging
   */
  minLogLevel: Config.LogLevel('MIN_LOG_LEVEL').pipe(Config.withDefault('Info')),
  /**
   * Logging uses a mixture of effect logging and tracing: log lines are recorded as events of the
   * traces. Where logs and traces are sent:
   *
   * - `ConsoleLogging`: to the console, using the default logger.
   * - `TxtLogging`: to a txt file.
   * - `JsonLogging`: to a JSON file.
   * - `DevTools`: to the DevToolsServer. In dev, you can use the DevTools vscode extension to view
   *   them.
   */
  loggingMode: loggingMode.pipe(Config.withDefault('DevTools')),
  /**
   * If true, the log file is replaced by a new one at program start. Otherwise, new logs are
   * appended to the existing log file. A log file is created is non exists in both cases. Ignored
   * when `loggingMode` is `ConsoleLogging` or `DevTools`.
   */
  replaceLogFile: Config.Boolean('REPLACE_LOG_FILE').pipe(Config.withDefault(true)),

  // Only if the program uses a `pg` database
  /** Host */
  dbHost: Config.String('DB_HOST').pipe(Config.withDefault('127.0.0.1')),
  /** Port */
  dbPort: Config.Finite('DB_PORT').pipe(Config.withDefault(5432)),
  /** Database name: we may want to try the dev Database in a prod environment */
  dbName: Config.String('DB_NAME').pipe(Config.withDefault('dev')),
  /** Database user for all operations but migrations */
  dbUser: Config.String('DB_USER').pipe(Config.withDefault('dev')),
  /** Password of `dbUser` for all operations but migrations */
  dbUserPassword: Config.Redacted('DB_USER_PASSWORD').pipe(
    Config.withDefault(Redacted.make('dev')),
  ),
  /** Database user for migrations only */
  dbMigrationUser: Config.String('DB_MIGRATION_USER').pipe(Config.withDefault('migration')),
  /** Password of `dbMigrationUser` */
  dbMigrationUserPassword: Config.Redacted('DB_MIGRATION_USER_PASSWORD').pipe(
    Config.withDefault(Redacted.make('migration')),
  ),
  /** Maximal number of connexions to the database */
  dbMaxConnections: Config.Finite('DB_MAX_CONNECTIONS').pipe(Config.withDefault(10)),

  // Only if the program uses a `pglite` database
  /** Db path expressed relatively to `pgRoot` */
  dbPath: Config.String('DB_PATH').pipe(Config.withDefault('.')),

  // Other configurations
  // ...
});

/**
 * The shape of the program configuration
 *
 * @category Models
 */
export type Shape = Config.Success<typeof configDescription>;

/**
 * The ProgConfig service
 *
 * @category Services
 */
export class ProgConfig extends Context.Service<ProgConfig, Shape>()(moduleTag) {
  /** ProgConfig `Layer` */
  static layer = Layer.effect(
    ProgConfig,
    Effect.gen(function* () {
      const { readFileString } = yield* FileSystem.FileSystem;
      const { settingsPath, retryPolicy } = yield* Constants.Constants;

      /**
       * Read config from a `settings.env` file. If there is no such file, e.g. in dev, default
       * values are used (so always define some for values used in the dev environment)
       */
      const settings = yield* readFileString(settingsPath, 'utf8').pipe(
        Effect.catchReason('PlatformError', 'NotFound', () =>
          Effect.gen(function* () {
            yield* Effect.log(`'${settingsPath}' not found: using default configuration`);
            return '';
          }),
        ),
        Effect.retry(retryPolicy),
      );
      return yield* pipe(settings, ConfigProvider.fromDotEnvContents, configDescription.parse);
    }),
  ).pipe(Layer.withSpan('Building configuration Layer'));

  /** ProgConfig live `Layer` */
  static live = Layer.provide(ProgConfig.layer, [
    NodeFileSystem.layer,
    Constants.Constants.live,
  ]).pipe(Layer.withSpan('Building configuration live Layer'));

  /**
   * Test configuration layer. These values must not change so tests always happen in the same
   * environment. Databases are not accessed in test env: all requests return fixed values => Db
   * configuration needs not be mocked
   */
  static test = Layer.succeed(ProgConfig, {
    maxConcurrencyNumber: 10,
    minLogLevel: 'Debug',
    loggingMode: 'ConsoleLogging',
    replaceLogFile: true,
  }).pipe(Layer.withSpan('Building configuration test Layer'));
}
