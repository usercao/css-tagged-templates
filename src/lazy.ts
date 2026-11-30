import type { Disposable } from 'vscode'

import { extensionDisplayName } from './constants'

export interface LazyRuntime<Runtime extends Disposable> {
  readonly current: Runtime | undefined
  dispose(): void
  load(): Promise<Runtime>
  reportError(error: unknown): void
  /** Disposes the loaded runtime so that the next use creates a fresh one. */
  reset(): void
  use<Result>(
    callback: (runtime: Runtime) => Result | PromiseLike<Result>,
    fallback: Result,
  ): Promise<Result>
}

/** Rejects loads that were still in flight when the runtime was reset. */
class LazyRuntimeResetError extends Error {}

/** A failed load is reused for this long before the next use tries again. */
export const lazyRuntimeRetryDelayMilliseconds = 30_000

/** Loads a runtime on first use, so that its module is only imported when it is needed. */
export function lazy<Runtime extends Disposable>(
  name: string,
  loadRuntime: () => Promise<Runtime>,
): LazyRuntime<Runtime> {
  let current: Runtime | undefined
  let promise: Promise<Runtime> | undefined
  let failure: { at: number; promise: Promise<Runtime> } | undefined
  let generation = 0
  let isDisposed = false
  let hasReportedError = false

  const reportError = (error: unknown) => {
    if (!hasReportedError && !(error instanceof LazyRuntimeResetError)) {
      hasReportedError = true
      console.error(`${extensionDisplayName}: unable to load the ${name}.`, error)
    }
  }
  const load = () => {
    if (!promise) {
      if (failure && Date.now() - failure.at < lazyRuntimeRetryDelayMilliseconds) {
        return failure.promise
      }

      failure = undefined
      const loadGeneration = generation
      const loading = loadRuntime().then((runtime) => {
        if (loadGeneration !== generation) {
          runtime.dispose()
          throw new LazyRuntimeResetError(`The ${name} was reset while loading.`)
        }

        current = runtime

        if (isDisposed) {
          runtime.dispose()
        }

        return runtime
      })

      promise = loading
      // A failure can be transient, for example while the extension is being updated, so a
      // later use loads again instead of keeping the feature off for the whole session.
      loading.catch((error: unknown) => {
        if (promise === loading && !(error instanceof LazyRuntimeResetError)) {
          promise = undefined
          failure = { at: Date.now(), promise: loading }
        }
      })
    }

    return promise
  }

  return {
    get current() {
      return current
    },
    dispose() {
      isDisposed = true
      current?.dispose()
    },
    load,
    reportError,
    reset() {
      generation += 1
      current?.dispose()
      current = undefined
      promise = undefined
      failure = undefined
    },
    async use(callback, fallback) {
      if (isDisposed) {
        return fallback
      }

      try {
        const runtime = await load()

        return isDisposed ? fallback : await callback(runtime)
      } catch (error) {
        reportError(error)
        return fallback
      }
    },
  }
}
