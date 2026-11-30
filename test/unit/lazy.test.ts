import { describe, expect, it, vi } from 'vitest'

import { lazy } from '../../src/lazy'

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
