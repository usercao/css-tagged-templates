import { extensionDisplayName } from './constants'

/** Extensions that also inject CSS grammar and completions into tagged templates. */
const conflictingExtensionIds = [
  'styled-components.vscode-styled-components',
  'jpoissonnier.vscode-styled-components',
] as const

const showExtensionAction = 'Show Extension'

export interface ConflictWarningHost {
  isInstalled(extensionId: string): boolean
  markWarned(): void | PromiseLike<void>
  openExtension(extensionId: string): unknown
  showWarning(message: string, ...actions: string[]): PromiseLike<string | undefined>
  wasWarned(): boolean
}

/** Warns once, ever, when an extension that duplicates this one's features is enabled. */
export async function warnAboutConflictingExtensions(host: ConflictWarningHost): Promise<void> {
  if (host.wasWarned()) {
    return
  }

  const extensionId = conflictingExtensionIds.find((id) => host.isInstalled(id))

  if (!extensionId) {
    return
  }

  // Record before awaiting so concurrent checks cannot show the warning twice.
  await host.markWarned()

  const action = await host.showWarning(
    `${extensionDisplayName} and vscode-styled-components both add CSS highlighting and completions to tagged templates, so suggestions and highlighting appear twice. Disable one of them.`,
    showExtensionAction,
  )

  if (action === showExtensionAction) {
    await host.openExtension(extensionId)
  }
}
