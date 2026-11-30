import type { TemplateLibraryId } from '../libraries/profiles'

export type TemplateTag = 'styled' | 'css' | 'globalStyle' | 'keyframes'

/** How a template's CSS is structured, which decides how it is embedded in a virtual document. */
export type TemplateKind = 'declarations' | 'keyframes' | 'stylesheet'

/** `scss` covers stylis-based libraries, which accept `//` comments and Sass-style nesting. */
export type CssDialect = 'css' | 'scss'

export interface OffsetRange {
  start: number
  end: number
}

export interface Template {
  bodyEnd: number
  bodyStart: number
  dialect: CssDialect
  interpolations: readonly OffsetRange[]
  kind: TemplateKind
  library: TemplateLibraryId
  maskedBody: string
  tag: TemplateTag
}

export interface TemplateDocument {
  languageId: string
  source: string
  uri: string
  version: number
}
