import type { CssDialect, TemplateKind, TemplateTag } from '../template/types'

const templateKinds: Readonly<Record<TemplateTag, TemplateKind>> = {
  css: 'declarations',
  globalStyle: 'stylesheet',
  keyframes: 'keyframes',
  styled: 'declarations',
}

export function getTemplateKind(tag: TemplateTag): TemplateKind {
  return templateKinds[tag]
}

export const templateLibraryIds = ['styled-components', 'yak'] as const

export type TemplateLibraryId = (typeof templateLibraryIds)[number]

export interface TemplateLibraryProfile {
  /** The tag bound by a default import, if the library has one. */
  defaultImport?: TemplateTag
  dialect: CssDialect
  /** Exported template tags, matched both as named imports and as namespace members. */
  exports: Readonly<Record<string, TemplateTag>>
  id: TemplateLibraryId
  moduleSpecifiers: readonly string[]
}

export const templateLibraryProfiles: readonly TemplateLibraryProfile[] = [
  {
    defaultImport: 'styled',
    dialect: 'scss',
    exports: {
      createGlobalStyle: 'globalStyle',
      css: 'css',
      keyframes: 'keyframes',
      styled: 'styled',
    },
    id: 'styled-components',
    moduleSpecifiers: ['styled-components'],
  },
  {
    dialect: 'css',
    exports: {
      css: 'css',
      globalStyle: 'globalStyle',
      keyframes: 'keyframes',
      styled: 'styled',
    },
    id: 'yak',
    moduleSpecifiers: ['@yak/react', '@yak/solid'],
  },
]

export function getTemplateLibraryProfiles(
  enabledIds: readonly string[] = templateLibraryIds,
): readonly TemplateLibraryProfile[] {
  const enabledProfileIds = new Set(enabledIds)

  return templateLibraryProfiles.filter((profile) => enabledProfileIds.has(profile.id))
}

export function getTemplateLibraryProfile(
  moduleSpecifier: string,
  enabledProfiles: readonly TemplateLibraryProfile[],
): TemplateLibraryProfile | undefined {
  return enabledProfiles.find((profile) => profile.moduleSpecifiers.includes(moduleSpecifier))
}

// Cheap text check used before parsing: a file that never mentions an enabled module cannot import it.
export function mightImportTemplateLibrary(
  source: string,
  enabledProfiles: readonly TemplateLibraryProfile[],
): boolean {
  return enabledProfiles.some((profile) =>
    profile.moduleSpecifiers.some((specifier) => source.includes(specifier)),
  )
}
