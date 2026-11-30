import {
  getCSSLanguageService,
  getSCSSLanguageService,
  type CompletionItem,
  type LanguageService,
  type Stylesheet,
} from 'vscode-css-languageservice'
import { TextDocument } from 'vscode-languageserver-textdocument'

import type { CssDialect } from '../template/types'

export const cssLanguageService = getCSSLanguageService()
const scssLanguageService = getSCSSLanguageService()

export function getLanguageService(dialect: CssDialect): LanguageService {
  return dialect === 'scss' ? scssLanguageService : cssLanguageService
}

type StylesheetParser = Pick<LanguageService, 'parseStylesheet'>

// Keyed by parser too: a shared virtual document can be read by services of different dialects.
const stylesheets = new WeakMap<StylesheetParser, WeakMap<TextDocument, Stylesheet>>()

/** Parses a virtual CSS document once per service, however many features ask for it. */
export function getStylesheet(
  languageService: StylesheetParser,
  document: TextDocument,
): Stylesheet {
  let documentStylesheets = stylesheets.get(languageService)

  if (!documentStylesheets) {
    documentStylesheets = new WeakMap()
    stylesheets.set(languageService, documentStylesheets)
  }

  let stylesheet = documentStylesheets.get(document)

  if (!stylesheet) {
    stylesheet = languageService.parseStylesheet(document)
    documentStylesheets.set(document, stylesheet)
  }

  return stylesheet
}

let sassOnlyCompletionKeys: ReadonlySet<string> | undefined

/**
 * The SCSS service parses stylis syntax such as `//` comments, but it also suggests Sass
 * functions and directives that stylis does not support; those are filtered out.
 */
export function isSassOnlyCompletion(item: Pick<CompletionItem, 'kind' | 'label'>): boolean {
  sassOnlyCompletionKeys ??= computeSassOnlyCompletionKeys()

  return sassOnlyCompletionKeys.has(completionKey(item))
}

function computeSassOnlyCompletionKeys(): ReadonlySet<string> {
  const samples = [':root {\n  |\n}', ':root {\n  color: |\n}', ':root {\n  width: |\n}', '|']
  const keys = new Set<string>()

  for (const sample of samples) {
    const cssKeys = new Set(complete(cssLanguageService, 'css', sample).map(completionKey))

    for (const item of complete(scssLanguageService, 'scss', sample)) {
      if (!cssKeys.has(completionKey(item))) {
        keys.add(completionKey(item))
      }
    }
  }

  return keys
}

function complete(languageService: LanguageService, languageId: string, sample: string) {
  const offset = sample.indexOf('|')
  const document = TextDocument.create('sample', languageId, 0, sample.replace('|', ''))

  return languageService.doComplete(
    document,
    document.positionAt(offset),
    languageService.parseStylesheet(document),
  ).items
}

function completionKey(item: Pick<CompletionItem, 'kind' | 'label'>): string {
  return `${item.kind ?? ''}:${item.label}`
}
