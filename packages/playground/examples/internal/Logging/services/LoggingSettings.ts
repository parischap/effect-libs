import { Context, Effect, Layer, Logger, pipe, References, Tracer } from 'effect';

import * as ProgConfig from '../../services/ProgConfig.js';

/**
 * Layer that applies the logging settings according to the configuration file
 *
 * @category Layers
 */
export const live = Layer.unwrap(
  Effect.gen(function* () {
    const { minLogLevel } = yield* ProgConfig.Service;

    const levelsLayer = Layer.succeedContext(
      pipe(
        Context.make(References.MinimumLogLevel, minLogLevel),
        Context.add(Tracer.MinimumTraceLevel, minLogLevel),
      ),
    );

    if (minLogLevel !== 'None') return levelsLayer;

    return Layer.mergeAll(
      levelsLayer,
      Logger.layer([]),
      Layer.succeedContext(Context.make(References.TracerEnabled, false)),
    );
  }),
);
