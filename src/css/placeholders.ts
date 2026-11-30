import type { OffsetRange, Template } from '../template/types'
import { scanCss, walkCssStructure } from './scanner'

type PlaceholderKind =
  | 'comment'
  | 'condition'
  | 'declaration'
  | 'hex'
  | 'identifier'
  | 'number'
  | 'property'

interface PlaceholderContext {
  /** Brace depth inside the template body. */
  depth: number
  /** Names of the functions whose parentheses enclose the placeholder, innermost last. */
  functions: readonly string[]
  isProtected: boolean
  /** Statement text between the previous `;`, `{`, or `}` and the placeholder. */
  statementBefore: string
}

const conditionAtRules = /^\s*@(?:container|media|supports)\b/i

/**
 * Replaces each interpolation in the masked body with a same-length placeholder that keeps the
 * surrounding CSS valid. Placeholders also cover the line breaks inside an interpolation, because
 * the interpolated runtime value never contains the source line breaks and keeping them would
 * split names, preludes, strings, and url() arguments.
 */
export function fillInterpolations(template: Template): string {
  if (template.interpolations.length === 0) {
    return template.maskedBody
  }

  const body = template.maskedBody
  const boundaries: number[] = []
  const lineComments = template.dialect === 'scss'
  const { protectedRanges } = scanCss(body, {
    lineComments,
    onCode: (character, offset) => {
      if (character === ';' || character === '{' || character === '}') {
        boundaries.push(offset)
      }
      return undefined
    },
  })
  // Comments carry no CSS meaning, so context checks read the body with them blanked out.
  const code = protectedRanges.reduce(
    (text, range) =>
      range.kind === 'comment'
        ? text.slice(0, range.start) + ' '.repeat(range.end - range.start) + text.slice(range.end)
        : text,
    body,
  )

  let filled = ''
  let offset = 0

  for (const interpolation of template.interpolations) {
    filled += body.slice(offset, interpolation.start)
    filled += createPlaceholder(
      interpolation.end - interpolation.start,
      getPlaceholderKind(template, code, boundaries, interpolation, lineComments),
    )
    offset = interpolation.end
  }

  return filled + body.slice(offset)
}

function getPlaceholderKind(
  template: Template,
  code: string,
  boundaries: readonly number[],
  interpolation: OffsetRange,
  lineComments: boolean,
): PlaceholderKind {
  const body = template.maskedBody
  const context = getContext(body, interpolation.start, lineComments)
  const previousCharacter = body[interpolation.start - 1]
  const nextCharacter = body[interpolation.end]

  if (context.isProtected || context.functions.at(-1) === 'url') {
    return 'identifier'
  }

  if (previousCharacter === '#') {
    return 'hex'
  }

  if (nextCharacter !== undefined && /[%a-z]/i.test(nextCharacter)) {
    return 'number'
  }

  const nextBoundary = boundaries.find((boundary) => boundary >= interpolation.end)
  const after = code.slice(interpolation.end, nextBoundary ?? body.length)
  const lineBreak = after.search(/[\r\n]/)
  const restOfLine = lineBreak === -1 ? after : after.slice(0, lineBreak)
  const before = code.slice(
    interpolation.start - context.statementBefore.length,
    interpolation.start,
  )
  const opensBlock = nextBoundary !== undefined && body[nextBoundary] === '{'

  if (before.trim() === '' && restOfLine.trim() === '' && after.trimStart() !== '') {
    // Alone on its line: a mixin, unless the next code character opens its block.
    if (!(opensBlock && after.trim() === '')) {
      return acceptsDeclarations(template, context.depth) ? 'declaration' : 'comment'
    }
  }

  // Anything that ends in `{` is a selector or an at-rule prelude.
  if (opensBlock) {
    return conditionAtRules.test(before) && context.functions.length === 0
      ? 'condition'
      : 'identifier'
  }

  if (before.trim() === '') {
    if (restOfLine.trim() === '') {
      return acceptsDeclarations(template, context.depth) ? 'declaration' : 'comment'
    }

    if (after.trimStart().startsWith(':')) {
      return 'property'
    }
  }

  return 'identifier'
}

/** Whether a standalone placeholder at this depth stands for declarations rather than rules. */
function acceptsDeclarations(template: Template, depth: number): boolean {
  switch (template.kind) {
    case 'stylesheet':
    case 'keyframes':
      return depth > 0
    default:
      return true
  }
}

function getContext(body: string, offset: number, lineComments: boolean): PlaceholderContext {
  const state = walkCssStructure(body, { endOffset: offset, lineComments })

  return {
    depth: state.blocks.length,
    functions: state.functions,
    isProtected: state.inComment || state.quote !== undefined,
    statementBefore: body.slice(state.statementStart, offset),
  }
}

function createPlaceholder(length: number, kind: PlaceholderKind): string {
  const fill = (character: string) => character.repeat(length)

  switch (kind) {
    case 'number':
      return fill('0')
    case 'hex':
      return length >= 3 ? `000${' '.repeat(length - 3)}` : fill('0')
    case 'property':
      return length >= 3 ? `--${'_'.repeat(length - 2)}` : fill('_')
    // Self-terminating, so several mixins on one line stay separate declarations.
    case 'declaration':
      return length >= 6
        ? `--${'_'.repeat(length - 5)}:_;`
        : `a:_;${' '.repeat(length - 4)}`.slice(0, length)
    case 'condition':
      return length >= 5 ? `(${'_'.repeat(length - 4)}:_)` : fill('_')
    case 'comment':
      return length >= 4 ? `/*${' '.repeat(length - 4)}*/` : fill(' ')
    default:
      return fill('_')
  }
}
