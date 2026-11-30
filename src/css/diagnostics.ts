import {
  DiagnosticSeverity,
  getDefaultCSSDataProvider,
  type Diagnostic as CssDiagnostic,
  type LanguageService,
} from 'vscode-css-languageservice'

import type { OffsetRange } from '../template/types'
import { walkCssStructure } from './scanner'
import { getStylesheet } from './service'
import { mapVirtualCssRangeToTemplateOffsets, type VirtualCssDocument } from './virtualDocument'

export interface MappedCssDiagnostic {
  diagnostic: CssDiagnostic
  range: OffsetRange
}

// Virtual documents are shared by templates with the same content, so validation runs once per
// document, while the mapping to source offsets depends on the template position.
const virtualDiagnostics = new WeakMap<VirtualCssDocument['document'], CssDiagnostic[]>()
const mappedDiagnostics = new WeakMap<VirtualCssDocument, MappedCssDiagnostic[]>()

export function getMappedCssDiagnostics(
  cssLanguageService: LanguageService,
  virtualCss: VirtualCssDocument,
): MappedCssDiagnostic[] {
  let diagnostics = mappedDiagnostics.get(virtualCss)

  if (!diagnostics) {
    diagnostics = mapCssDiagnostics(
      getVirtualDiagnostics(cssLanguageService, virtualCss),
      virtualCss,
    )
    mappedDiagnostics.set(virtualCss, diagnostics)
  }

  return diagnostics
}

function getVirtualDiagnostics(
  cssLanguageService: LanguageService,
  { document }: VirtualCssDocument,
): CssDiagnostic[] {
  let diagnostics = virtualDiagnostics.get(document)

  if (!diagnostics) {
    diagnostics = [
      ...cssLanguageService.doValidation(document, getStylesheet(cssLanguageService, document)),
      ...lintKeyframeProperties(document),
    ]
    virtualDiagnostics.set(document, diagnostics)
  }

  return diagnostics
}

function mapCssDiagnostics(
  diagnostics: readonly CssDiagnostic[],
  virtualCss: VirtualCssDocument,
): MappedCssDiagnostic[] {
  return diagnostics.flatMap((diagnostic) => {
    const range =
      mapVirtualCssRangeToTemplateOffsets(diagnostic.range, virtualCss) ??
      mapWrapperSyntaxError(diagnostic, virtualCss)

    return range ? [{ diagnostic, range }] : []
  })
}

const unbalancedEndCodes = new Set([
  'css-rbracketexpected',
  'css-rcurlyexpected',
  'css-rparentexpected',
])

/**
 * Bracket errors caused by the template body can land in the wrapper suffix: a stray `}` closes
 * the wrapper so its own `}` is reported, and missing `)`, `]`, or `}` are reported at the end of
 * the text. A stray brace is reported on itself, a missing closer at the end of the template.
 * Other errors there, such as an unfinished declaration being typed, stay hidden.
 */
function mapWrapperSyntaxError(
  diagnostic: CssDiagnostic,
  virtualCss: VirtualCssDocument,
): OffsetRange | undefined {
  const { document, prefixLength, template } = virtualCss
  const bodyEnd = prefixLength + template.maskedBody.length
  const code = String(diagnostic.code)

  if (
    diagnostic.severity !== DiagnosticSeverity.Error ||
    (code !== 'css-ruleorselectorexpected' && !unbalancedEndCodes.has(code)) ||
    document.offsetAt(diagnostic.range.start) < bodyEnd
  ) {
    return undefined
  }

  const strayBrace = findStrayClosingBrace(
    document.getText().slice(prefixLength, bodyEnd),
    template.dialect === 'scss',
  )

  if (strayBrace !== undefined) {
    return { start: template.bodyStart + strayBrace, end: template.bodyStart + strayBrace + 1 }
  }

  return unbalancedEndCodes.has(code)
    ? { start: template.bodyEnd, end: template.bodyEnd }
    : undefined
}

/** The first `}` without a matching `{` in the body, which closes the wrapper early. */
function findStrayClosingBrace(body: string, lineComments: boolean): number | undefined {
  let strayBrace: number | undefined

  walkCssStructure(body, {
    lineComments,
    onCode: (character, offset, state) => {
      if (character === '}' && state.blocks.length === 0) {
        strayBrace = offset
        return Number.POSITIVE_INFINITY
      }
      return undefined
    },
  })

  return strayBrace
}

let knownProperties: ReadonlySet<string> | undefined
const keyframesExpression = /@(?:-[a-z]+-)?keyframes(?![-\w])/i

/**
 * The CSS language service does not report unknown properties inside `@keyframes` blocks, which
 * is where keyframes templates and nested keyframes live.
 */
function lintKeyframeProperties(document: VirtualCssDocument['document']): CssDiagnostic[] {
  knownProperties ??= new Set(
    getDefaultCSSDataProvider()
      .provideProperties()
      .map((property) => property.name.toLowerCase()),
  )

  const text = document.getText()

  if (!keyframesExpression.test(text)) {
    return []
  }

  const diagnostics: CssDiagnostic[] = []

  walkCssStructure(text, {
    lineComments: document.languageId === 'scss',
    onCode: (character, offset, { blocks, statement }) => {
      // Declarations start a statement inside a keyframe step such as `from { … }`.
      if (
        /\s/.test(character) ||
        statement.trim() !== '' ||
        blocks.at(-1)?.kind !== 'rule' ||
        blocks.at(-2)?.kind !== 'keyframes'
      ) {
        return
      }

      const name = /^[-\w]+(?=\s*:)/.exec(text.slice(offset))?.[0]

      if (name && !name.startsWith('-') && !knownProperties?.has(name.toLowerCase())) {
        diagnostics.push({
          code: 'unknownProperties',
          message: `Unknown property: '${name}'`,
          range: {
            start: document.positionAt(offset),
            end: document.positionAt(offset + name.length),
          },
          severity: DiagnosticSeverity.Warning,
          source: 'css',
        })
      }
    },
  })

  return diagnostics
}
