import {
  getDefaultCSSDataProvider,
  type Hover as CssHover,
  type IPropertyData,
  type IValueData,
  type LanguageService,
  type MarkupContent,
  type Range as CssRange,
} from 'vscode-css-languageservice'

import type { OffsetRange, Template } from '../template/types'
import { getStatementEnd, walkCssStructure } from './scanner'
import { getStylesheet } from './service'
import { mapVirtualRangeToSourceOffsets, type VirtualCssDocument } from './virtualDocument'

export interface MappedCssHover {
  contents: CssHover['contents']
  range: OffsetRange
}

interface CssDataEntry {
  description?: string | MarkupContent
  references?: readonly { name: string; url: string }[]
}

const cssDataProvider = getDefaultCSSDataProvider()

const cssProperties = new Map(
  cssDataProvider.provideProperties().map((property) => [property.name, property]),
)

const cssPseudoClasses = new Map(
  cssDataProvider.providePseudoClasses().map((pseudoClass) => [pseudoClass.name, pseudoClass]),
)

const cssPseudoElements = new Map(
  cssDataProvider
    .providePseudoElements()
    .map((pseudoElement) => [pseudoElement.name, pseudoElement]),
)

export function getMappedCssHover(
  cssLanguageService: LanguageService,
  cursorOffset: number,
  virtualCss: VirtualCssDocument,
): MappedCssHover | undefined {
  const { template } = virtualCss
  const cursorInBody = cursorOffset - template.bodyStart

  if (cursorInBody < 0 || cursorInBody > template.maskedBody.length) {
    return undefined
  }

  const lineComments = template.dialect === 'scss'
  const state = walkCssStructure(template.maskedBody, { endOffset: cursorInBody, lineComments })

  if (state.inComment || state.quote) {
    return undefined
  }

  const ownHover =
    getStatementEnd(template.maskedBody, cursorInBody, lineComments) === '{'
      ? getPseudoHover(template, cursorInBody, state.statementStart)
      : getValueHover(template, cursorInBody, state.statement)

  if (ownHover) {
    return ownHover
  }

  const cssHover = cssLanguageService.doHover(
    virtualCss.document,
    virtualCss.document.positionAt(virtualCss.prefixLength + cursorInBody),
    getStylesheet(cssLanguageService, virtualCss.document),
  )
  const range = cssHover?.range && toSourceRange(cssHover.range, virtualCss)

  return range ? { contents: cssHover.contents, range } : undefined
}

/** The CSS language service shows selector specificity; this adds the pseudo-class docs. */
function getPseudoHover(
  template: Template,
  cursorInBody: number,
  statementStart: number,
): MappedCssHover | undefined {
  const pseudoMatch = findPseudoAtOffset(template.maskedBody, cursorInBody, statementStart)

  if (!pseudoMatch) {
    return undefined
  }

  const data = pseudoMatch.text.startsWith('::')
    ? cssPseudoElements.get(pseudoMatch.text)
    : cssPseudoClasses.get(pseudoMatch.text)
  const contents = data && toCssDataContents(data)

  if (!contents) {
    return undefined
  }

  return {
    contents,
    range: {
      start: template.bodyStart + pseudoMatch.start,
      end: template.bodyStart + pseudoMatch.end,
    },
  }
}

/** Keyword values such as `display: grid` get their own description instead of the property's. */
function getValueHover(
  template: Template,
  cursorInBody: number,
  statement: string,
): MappedCssHover | undefined {
  // `statement` ends at the cursor, so a match means the cursor is after the colon.
  const propertyName = /^\s*([\w-]+)\s*:/.exec(statement)?.[1]
  const property = propertyName && cssProperties.get(propertyName)

  if (!property) {
    return undefined
  }

  const valueToken = getValueTokenAtOffset(template.maskedBody, cursorInBody)

  if (!valueToken) {
    return undefined
  }

  const data = findValueData(property, valueToken.text, valueToken.isFunction)
  const contents = data && toCssDataContents(data)

  if (!contents) {
    return undefined
  }

  return {
    contents,
    range: {
      start: template.bodyStart + valueToken.start,
      end: template.bodyStart + valueToken.end,
    },
  }
}

function getValueTokenAtOffset(
  body: string,
  cursorInBody: number,
):
  | {
      end: number
      isFunction: boolean
      start: number
      text: string
    }
  | undefined {
  let start = Math.min(cursorInBody, body.length)
  let end = Math.min(cursorInBody, body.length)

  while (start > 0 && isCssIdentifierCharacter(body[start - 1])) {
    start -= 1
  }

  while (end < body.length && isCssIdentifierCharacter(body[end])) {
    end += 1
  }

  if (start === end) {
    return undefined
  }

  return {
    end,
    isFunction: body[end] === '(',
    start,
    text: body.slice(start, end),
  }
}

function findValueData(
  property: IPropertyData,
  token: string,
  isFunction: boolean,
): IValueData | undefined {
  const functionName = isFunction ? `${token}()` : undefined

  return property.values?.find(
    (value) =>
      value.name === token ||
      (functionName !== undefined && value.name.replace(/\(.*/, '()') === functionName),
  )
}

function findPseudoAtOffset(
  body: string,
  cursorInBody: number,
  statementStart: number,
): { end: number; start: number; text: string } | undefined {
  const pattern = /:{1,2}[-\w]+/g
  pattern.lastIndex = statementStart

  for (let match = pattern.exec(body); match; match = pattern.exec(body)) {
    const start = match.index
    const end = start + match[0].length

    if (cursorInBody >= start && cursorInBody <= end) {
      return { end, start, text: match[0] }
    }
  }

  return undefined
}

function isCssIdentifierCharacter(character: string | undefined): boolean {
  return character !== undefined && /[-\w]/.test(character)
}

function toCssDataContents(entry: CssDataEntry): CssHover['contents'] | undefined {
  if (!entry.description) {
    return undefined
  }

  const description =
    typeof entry.description === 'string' ? entry.description : entry.description.value
  const references = entry.references ?? []
  const referenceMarkdown = references
    .map((reference) => `[${reference.name}](${reference.url})`)
    .join('\n\n')

  return {
    kind: 'markdown',
    value: referenceMarkdown ? `${description}\n\n${referenceMarkdown}` : description,
  }
}

function toSourceRange(range: CssRange, virtualCss: VirtualCssDocument): OffsetRange | undefined {
  return mapVirtualRangeToSourceOffsets(
    virtualCss.document.offsetAt(range.start),
    virtualCss.document.offsetAt(range.end),
    virtualCss.prefixLength,
    virtualCss.template.bodyStart,
    virtualCss.template.maskedBody.length,
  )
}
