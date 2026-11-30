import { describe, expect, it, vi } from 'vitest'

import { lazy, lazyRuntimeRetryDelayMilliseconds } from '../../src/lazy'

function deferred<Value>() {
  let resolve!: (value: Value) => void
  const promise = new Promise<Value>((done) => {
    resolve = done
  })

  return { promise, resolve }
}

function fakeRuntime() {
  return { dispose: vi.fn() }
}

describe('lazy runtime', () => {
  it('disposes a runtime that finishes loading after a reset', async () => {
    const pending = deferred<ReturnType<typeof fakeRuntime>>()
    const runtime = lazy('test runtime', () => pending.promise)
    const result = runtime.use(() => 'loaded', 'fallback')

    runtime.reset()
    const stale = fakeRuntime()
    pending.resolve(stale)

    expect(await result).toBe('fallback')
    expect(stale.dispose).toHaveBeenCalledOnce()
    expect(runtime.current).toBeUndefined()
  })

  it('loads a fresh runtime after a reset', async () => {
    const runtimes = [fakeRuntime(), fakeRuntime()]
    let loads = 0
    const runtime = lazy('test runtime', async () => runtimes[loads++])

    await runtime.load()
    runtime.reset()

    expect(runtimes[0].dispose).toHaveBeenCalledOnce()
    expect(await runtime.load()).toBe(runtimes[1])
    expect(runtime.current).toBe(runtimes[1])
  })

  it('retries a failed load after the retry delay', async () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const loaded = fakeRuntime()
    const loadRuntime = vi
      .fn<() => Promise<ReturnType<typeof fakeRuntime>>>()
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValue(loaded)
    const runtime = lazy('test runtime', loadRuntime)

    try {
      expect(await runtime.use(() => 'loaded', 'fallback')).toBe('fallback')
      expect(await runtime.use(() => 'loaded', 'fallback')).toBe('fallback')
      expect(loadRuntime).toHaveBeenCalledOnce()

      vi.advanceTimersByTime(lazyRuntimeRetryDelayMilliseconds)

      expect(await runtime.use(() => 'loaded', 'fallback')).toBe('loaded')
      expect(loadRuntime).toHaveBeenCalledTimes(2)
      expect(runtime.current).toBe(loaded)
    } finally {
      error.mockRestore()
      vi.useRealTimers()
    }
  })

  it('does not report a reset as a load failure', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = deferred<ReturnType<typeof fakeRuntime>>()
    const runtime = lazy('test runtime', () => pending.promise)
    const result = runtime.use(() => 'loaded', 'fallback')

    runtime.reset()
    pending.resolve(fakeRuntime())
    await result

    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })
})
