import type { Range as CssRange } from 'vscode-css-languageservice'
import { TextDocument } from 'vscode-languageserver-textdocument'

import { virtualDocumentScheme } from '../constants'
import type { OffsetRange, Template, TemplateKind } from '../template/types'
import { fillInterpolations } from './placeholders'
import { getStatementEnd, stripComments, walkCssStructure } from './scanner'

export interface VirtualCssText {
  prefixLength: number
  text: string
}

const virtualWrappers: Readonly<Record<TemplateKind, { prefix: string; suffix: string }>> = {
  declarations: { prefix: ':root {\n', suffix: '\n}' },
  keyframes: { prefix: '@keyframes _ {\n', suffix: '\n}' },
  stylesheet: { prefix: '', suffix: '' },
}

// CSS function names are case-insensitive, but the CSS language service only detects lowercase
// color functions. Lowercasing keeps every offset unchanged.
const colorFunctionExpression = /(?<![-\w])(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)(?=\()/gi

// A `css` fragment can also hold just a value (`css\`1px solid red\``) that is interpolated into a
// declaration elsewhere; `all` accepts any value, so it validates and completes as a value.
const valueWrapper = { prefix: ':root{all:\n', suffix: '\n}' }

export function createVirtualCssText(template: Template): VirtualCssText {
  const isValue = isValueFragment(template)
  const { prefix, suffix } = isValue ? valueWrapper : virtualWrappers[template.kind]
  const filled = fillInterpolations(template).replace(colorFunctionExpression, (name) =>
    name.toLowerCase(),
  )
  const body =
    isValue || template.kind === 'keyframes' ? filled : rewriteNestedLayers(filled, template)

  return {
    text: `${prefix}${body}${suffix}`,
    prefixLength: prefix.length,
  }
}

export function mapVirtualRangeToSourceOffsets(
  virtualStart: number,
  virtualEnd: number,
  prefixLength: number,
  sourceStart: number,
  sourceLength: number,
): OffsetRange | undefined {
  const start = virtualStart - prefixLength
  const end = virtualEnd - prefixLength

  if (start < 0 || end < start || end > sourceLength) {
    return undefined
  }

  return {
    start: sourceStart + start,
    end: sourceStart + end,
  }
}

export interface VirtualCssDocument {
  document: TextDocument
  prefixLength: number
  template: Template
}

export function createVirtualCssDocument(
  template: Template,
  uri: string,
  version: number,
): VirtualCssDocument {
  const { prefixLength, text } = createVirtualCssText(template)

  return {
    document: TextDocument.create(uri, template.dialect, version, text),
    prefixLength,
    template,
  }
}

interface SharedVirtualCss {
  document: TextDocument
  prefixLength: number
}

const virtualCssByTemplate = new WeakMap<Template, VirtualCssDocument>()
/** Least recently used last; templates with the same content share one parsed document. */
const sharedVirtualCss = new Map<string, SharedVirtualCss>()
const maxSharedVirtualCss = 256
let nextSharedVirtualCssId = 0

/**
 * The virtual document of a template. Every successful parse creates new template objects, so
 * documents are shared by content: an edit then only reparses and revalidates the templates whose
 * CSS it changed. Results that depend on the template position are cached per returned object.
 */
export function getVirtualCssDocument(template: Template): VirtualCssDocument {
  let virtualCss = virtualCssByTemplate.get(template)

  if (virtualCss) {
    return virtualCss
  }

  const key = getTemplateContentKey(template)
  let shared = sharedVirtualCss.get(key)

  if (shared) {
    sharedVirtualCss.delete(key)
  } else {
    const { prefixLength, text } = createVirtualCssText(template)

    nextSharedVirtualCssId += 1
    shared = {
      document: TextDocument.create(
        `${virtualDocumentScheme}:/${nextSharedVirtualCssId}.${template.dialect}`,
        template.dialect,
        1,
        text,
      ),
      prefixLength,
    }

    if (sharedVirtualCss.size >= maxSharedVirtualCss) {
      sharedVirtualCss.delete(sharedVirtualCss.keys().next().value as string)
    }
  }

  sharedVirtualCss.set(key, shared)
  virtualCss = { ...shared, template }
  virtualCssByTemplate.set(template, virtualCss)

  return virtualCss
}

/** Everything `createVirtualCssText` reads from a template. */
function getTemplateContentKey(template: Template): string {
  const interpolations = template.interpolations
    .map((interpolation) => `${interpolation.start}-${interpolation.end}`)
    .join(',')

  return `${template.dialect}\0${template.kind}\0${template.tag}\0${interpolations}\0${template.maskedBody}`
}

/** Maps a virtual range to source offsets when it covers only static template text. */
export function mapVirtualCssRangeToTemplateOffsets(
  range: CssRange,
  virtualCss: VirtualCssDocument,
): OffsetRange | undefined {
  const { document, prefixLength, template } = virtualCss
  const virtualStart = document.offsetAt(range.start)
  const virtualEnd = document.offsetAt(range.end)

  if (virtualEnd <= virtualStart) {
    return undefined
  }

  const sourceRange = mapVirtualRangeToSourceOffsets(
    virtualStart,
    virtualEnd,
    prefixLength,
    template.bodyStart,
    template.maskedBody.length,
  )

  return sourceRange && isStaticTemplateRange(sourceRange, template) ? sourceRange : undefined
}

export function mapTemplateRangeToVirtualCssRange(
  range: OffsetRange,
  virtualCss: VirtualCssDocument,
): CssRange | undefined {
  const { document, prefixLength, template } = virtualCss

  if (!isStaticTemplateRange(range, template)) {
    return undefined
  }

  return {
    start: document.positionAt(prefixLength + range.start - template.bodyStart),
    end: document.positionAt(prefixLength + range.end - template.bodyStart),
  }
}

function isStaticTemplateRange(range: OffsetRange, template: Template) {
  if (
    range.end <= range.start ||
    range.start < template.bodyStart ||
    range.end > template.bodyEnd
  ) {
    return false
  }

  const start = range.start - template.bodyStart
  const end = range.end - template.bodyStart

  return !template.interpolations.some(
    (interpolation) => start < interpolation.end && end > interpolation.start,
  )
}

export function hasOverlappingEdits(edits: readonly { range: OffsetRange }[]): boolean {
  const ordered = [...edits].sort((left, right) => left.range.start - right.range.start)

  return ordered.some((edit, index) => index > 0 && ordered[index - 1].range.end > edit.range.start)
}

/**
 * The CSS language service parses a nested `@layer` block as a rule list, so declarations inside
 * it become errors. `&` plus padding keeps every offset and turns the layer name into a nested
 * selector, which accepts both declarations and rules. Top-level and statement forms are kept.
 */
function rewriteNestedLayers(body: string, template: Template): string {
  if (!/@layer(?![-\w])/i.test(body)) {
    return body
  }

  const wrapperDepth = template.kind === 'declarations' ? 1 : 0
  const lineComments = template.dialect === 'scss'
  const layerStarts: number[] = []

  walkCssStructure(body, {
    lineComments,
    onCode: (character, offset, state) => {
      if (
        character === '@' &&
        state.blocks.length + wrapperDepth > 0 &&
        /^@layer(?![-\w])/i.test(body.slice(offset, offset + 7)) &&
        getStatementEnd(body, offset + 6, lineComments) === '{'
      ) {
        layerStarts.push(offset)
      }
    },
  })

  return layerStarts.reduceRight(
    (text, start) => `${text.slice(0, start)}&     ${text.slice(start + 6)}`,
    body,
  )
}

/**
 * A value-shaped `css` fragment has no `:`, `;`, `{`, or `}` outside strings, comments, and
 * parentheses. A single identifier stays a declaration block, since it is usually a property name
 * being typed, and so do selector-like starts.
 */
function isValueFragment(template: Template): boolean {
  if (template.tag !== 'css' || template.kind !== 'declarations') {
    return false
  }

  let hasStructure = false
  const { protectedRanges } = walkCssStructure(template.maskedBody, {
    lineComments: template.dialect === 'scss',
    onCode: (character, _offset, state) => {
      if (state.functions.length === 0 && ':;{}'.includes(character)) {
        hasStructure = true
      }
    },
  })

  if (hasStructure) {
    return false
  }

  const code = stripComments(template.maskedBody, protectedRanges, false).trim()

  return code !== '' && !/^[-_a-z][-\w]*$/i.test(code) && !/^[&.[@>+~]/.test(code)
}
