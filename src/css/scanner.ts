import type { OffsetRange } from '../template/types'

interface CssProtectedRange extends OffsetRange {
  kind: 'comment' | 'string'
}

export interface CssScanResult {
  inComment: boolean
  protectedRanges: CssProtectedRange[]
  quote: '"' | "'" | undefined
}

export interface CssScanOptions {
  endOffset?: number
  /**
   * Treats `//` outside parentheses as a comment to the end of the line, as stylis does. Inside
   * parentheses, such as `url(//cdn.example.com/a.png)`, it stays code.
   */
  lineComments?: boolean
  /** Receives every character that is CSS syntax; may return a later offset to continue from. */
  onCode?: (character: string, offset: number) => number | void
  /**
   * Called once per entry of `snapshotOffsets` (ascending) with the state that a scan ending at
   * that offset would have, so one pass can answer questions about several offsets.
   */
  onSnapshot?: (index: number, state: Pick<CssScanResult, 'inComment' | 'quote'>) => void
  snapshotOffsets?: readonly number[]
  /** Where scanning starts, outside any comment, string, or parentheses. */
  startOffset?: number
}

/** Walks CSS text up to `endOffset`, skipping comments and quoted strings. */
export function scanCss(text: string, options: CssScanOptions = {}): CssScanResult {
  const {
    endOffset = text.length,
    lineComments = false,
    onCode,
    onSnapshot,
    snapshotOffsets = [],
    startOffset = 0,
  } = options
  const protectedRanges: CssProtectedRange[] = []
  let comment: 'block' | 'line' | undefined
  let quote: '"' | "'" | undefined
  let parentheses = 0
  let rangeStart = startOffset
  let offset = startOffset
  let nextSnapshot = 0
  const takeSnapshots = (untilOffset: number) => {
    while (nextSnapshot < snapshotOffsets.length && snapshotOffsets[nextSnapshot] <= untilOffset) {
      onSnapshot?.(nextSnapshot, { inComment: comment !== undefined, quote })
      nextSnapshot += 1
    }
  }

  while (offset < endOffset) {
    if (nextSnapshot < snapshotOffsets.length && snapshotOffsets[nextSnapshot] <= offset) {
      takeSnapshots(offset)
    }

    const character = text[offset]
    const nextCharacter = text[offset + 1]

    if (comment === 'block') {
      if (character === '*' && nextCharacter === '/') {
        comment = undefined
        offset += 2
        protectedRanges.push({ end: offset, kind: 'comment', start: rangeStart })
      } else {
        offset += 1
      }
      continue
    }

    if (comment === 'line') {
      if (character === '\n' || character === '\r') {
        comment = undefined
        protectedRanges.push({ end: offset, kind: 'comment', start: rangeStart })
      }
      offset += 1
      continue
    }

    if (quote) {
      if (character === '\\') {
        offset += 2
      } else {
        offset += 1

        if (character === quote) {
          quote = undefined
          protectedRanges.push({ end: offset, kind: 'string', start: rangeStart })
        }
      }
      continue
    }

    if (character === '/' && (nextCharacter === '*' || (lineComments && nextCharacter === '/'))) {
      if (nextCharacter === '*' || parentheses === 0) {
        comment = nextCharacter === '*' ? 'block' : 'line'
        rangeStart = offset
        offset += 2
        continue
      }
    }

    if (character === '"' || character === "'") {
      quote = character
      rangeStart = offset
      offset += 1
      continue
    }

    if (character === '(') {
      parentheses += 1
    } else if (character === ')') {
      parentheses = Math.max(parentheses - 1, 0)
    } else if (character === ';' || character === '{' || character === '}') {
      parentheses = 0
    }

    const nextOffset = onCode?.(character, offset)

    offset = typeof nextOffset === 'number' && nextOffset > offset ? nextOffset : offset + 1
  }

  takeSnapshots(Number.POSITIVE_INFINITY)

  if (comment || quote) {
    protectedRanges.push({
      end: Math.min(Math.max(offset, endOffset), text.length),
      kind: comment ? 'comment' : 'string',
      start: rangeStart,
    })
  }

  return { inComment: comment !== undefined, protectedRanges, quote }
}

/**
 * `text` without its comments. With `keepOffsets`, comments become spaces so every offset stays
 * the same; otherwise they are removed.
 */
export function stripComments(
  text: string,
  protectedRanges: readonly CssProtectedRange[],
  keepOffsets: boolean,
): string {
  const parts: string[] = []
  let offset = 0

  for (const range of protectedRanges) {
    if (range.kind === 'comment') {
      parts.push(text.slice(offset, range.start))

      if (keepOffsets) {
        parts.push(' '.repeat(range.end - range.start))
      }

      offset = range.end
    }
  }

  parts.push(text.slice(offset))
  return parts.join('')
}

/** Whether `offset` lies inside a comment or string of `text`. */
export function isCssOffsetProtected(text: string, offset: number, lineComments = false): boolean {
  const { inComment, quote } = scanCss(text, {
    endOffset: Math.min(offset, text.length),
    lineComments,
  })

  return inComment || quote !== undefined
}

/** The `;`, `{`, or `}` that ends the statement containing `offset`, if any. */
export function getStatementEnd(
  text: string,
  offset: number,
  lineComments = false,
): ';' | '{' | '}' | undefined {
  let end: ';' | '{' | '}' | undefined

  scanCss(text, {
    lineComments,
    startOffset: offset,
    onCode: (character) => {
      if (character === ';' || character === '{' || character === '}') {
        end = character
        return Number.POSITIVE_INFINITY
      }
      return undefined
    },
  })

  return end
}

type CssBlockKind = 'descriptor' | 'group' | 'keyframes' | 'rule'

interface CssBlock {
  /** Lowercase at-rule name, such as `@media`, for blocks opened by an at-rule. */
  atRuleName?: string
  kind: CssBlockKind
}

export interface CssStructureState {
  /** Open blocks, innermost last. */
  blocks: CssBlock[]
  /** Lowercase names of the open function parentheses in the current statement, innermost last. */
  functions: string[]
  /** Code text, without comments and strings, since the last `;`, `{`, or `}`. */
  statement: string
  /** Offset right after the last `;`, `{`, or `}`. */
  statementStart: number
}

export interface CssStructureOptions extends Omit<CssScanOptions, 'onCode' | 'onSnapshot'> {
  /** Receives every code character together with the state before that character. */
  onCode?: (character: string, offset: number, state: Readonly<CssStructureState>) => number | void
}

export type CssStructureSnapshot = Pick<CssScanResult, 'inComment' | 'quote'> & CssStructureState

const descriptorAtRuleNames = new Set([
  '@counter-style',
  '@font-face',
  '@font-feature-values',
  '@font-palette-values',
  '@page',
  '@position-try',
  '@property',
])

const keyframesAtRuleNames = new Set([
  '@keyframes',
  '@-moz-keyframes',
  '@-o-keyframes',
  '@-webkit-keyframes',
])

/** Walks CSS text tracking blocks, statements, and function parentheses. */
export function walkCssStructure(
  text: string,
  options: CssStructureOptions = {},
): CssScanResult & CssStructureState & { snapshots: CssStructureSnapshot[] } {
  const state: CssStructureState = { blocks: [], functions: [], statement: '', statementStart: 0 }
  const snapshots: CssStructureSnapshot[] = []
  const result = scanCss(text, {
    ...options,
    onSnapshot: (index, scanState) => {
      snapshots[index] = {
        ...scanState,
        blocks: [...state.blocks],
        functions: [...state.functions],
        statement: state.statement,
        statementStart: state.statementStart,
      }
    },
    onCode: (character, offset) => {
      const nextOffset = options.onCode?.(character, offset, state)

      if (character === '{' || character === '}' || character === ';') {
        if (character === '{') {
          state.blocks.push(getBlock(state.statement))
        } else if (character === '}') {
          state.blocks.pop()
        }

        state.functions.length = 0
        state.statement = ''
        state.statementStart = offset + 1
      } else {
        if (character === '(') {
          state.functions.push(/([-\w]+)\s*$/.exec(state.statement)?.[1]?.toLowerCase() ?? '')
        } else if (character === ')') {
          state.functions.pop()
        }

        state.statement += character
      }

      return nextOffset
    },
  })

  return { ...result, ...state, snapshots }
}

function getBlock(statement: string): CssBlock {
  const atRuleName = /^\s*(@[-\w]+)/.exec(statement)?.[1]?.toLowerCase()

  if (!atRuleName) {
    return { kind: 'rule' }
  }

  if (descriptorAtRuleNames.has(atRuleName)) {
    return { atRuleName, kind: 'descriptor' }
  }

  return { atRuleName, kind: keyframesAtRuleNames.has(atRuleName) ? 'keyframes' : 'group' }
}
