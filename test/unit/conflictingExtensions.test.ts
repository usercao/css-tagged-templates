import { describe, expect, it, vi } from 'vitest'

import {
  warnAboutConflictingExtensions,
  type ConflictWarningHost,
} from '../../src/conflictingExtensions'

function createHost(installed: readonly string[], action?: string) {
  let warned = false
  const host = {
    isInstalled: (extensionId: string) => installed.includes(extensionId),
    markWarned: vi.fn(() => {
      warned = true
    }),
    openExtension: vi.fn(),
    showWarning: vi.fn(async () => action),
    wasWarned: () => warned,
  } satisfies ConflictWarningHost

  return host
}

describe('conflicting extension warning', () => {
  it('warns once when vscode-styled-components is enabled, including its legacy ID', async () => {
    for (const extensionId of [
      'styled-components.vscode-styled-components',
      'jpoissonnier.vscode-styled-components',
    ]) {
      const host = createHost([extensionId])

      await Promise.all([
        warnAboutConflictingExtensions(host),
        warnAboutConflictingExtensions(host),
      ])
      await warnAboutConflictingExtensions(host)

      expect(host.showWarning).toHaveBeenCalledTimes(1)
      expect(host.markWarned).toHaveBeenCalledTimes(1)
      expect(host.openExtension).not.toHaveBeenCalled()
    }
  })

  it('opens the conflicting extension when the user asks for it', async () => {
    const host = createHost(['styled-components.vscode-styled-components'], 'Show Extension')

    await warnAboutConflictingExtensions(host)

    expect(host.openExtension).toHaveBeenCalledWith('styled-components.vscode-styled-components')
  })

  it('stays silent without a conflicting extension', async () => {
    const host = createHost(['esbenp.prettier-vscode'])

    await warnAboutConflictingExtensions(host)

    expect(host.showWarning).not.toHaveBeenCalled()
    expect(host.markWarned).not.toHaveBeenCalled()
  })
})
