import { describe, expect, it } from 'vitest'

import { isCssOffsetProtected, scanCss, walkCssStructure } from '../../src/css/scanner'

describe('CSS scanner', () => {
  it('reports comments and strings, including unterminated ones, as protected ranges', () => {
    const text = 'a { content: "x;y"; } /* note */ b { color: red } /* open'

    expect(
      scanCss(text).protectedRanges.map(({ kind, start, end }) => [kind, text.slice(start, end)]),
    ).toEqual([
      ['string', '"x;y"'],
      ['comment', '/* note */'],
      ['comment', '/* open'],
    ])
  })

  it('only passes CSS syntax characters to the callback and honors skip offsets', () => {
    const text = "a{b:'{'}/*}*/c{d:e}"
    const braces: number[] = []

    scanCss(text, {
      onCode: (character, offset) => {
        if (character === '{' || character === '}') {
          braces.push(offset)
        }

        return character === 'c' ? offset + 2 : undefined
      },
    })

    expect(braces.map((offset) => text[offset])).toEqual(['{', '}', '}'])
  })

  it('snapshots the state that a walk ending at each offset would report', () => {
    const text = "a { b: url(x /* c */ 'd\\'e') } @media (f) { g { h: i(j(k)) } } // l\nm"
    const offsets = [0, 4, 11, 15, 22, 25, 31, 48, 52, 56, 63, 66, text.length]
    const { snapshots } = walkCssStructure(text, { lineComments: true, snapshotOffsets: offsets })

    offsets.forEach((offset, index) => {
      const { blocks, functions, inComment, quote, statement, statementStart } = walkCssStructure(
        text,
        { endOffset: offset, lineComments: true },
      )

      expect(snapshots[index]).toEqual({
        blocks,
        functions,
        inComment,
        quote,
        statement,
        statementStart,
      })
    })
  })

  it('detects offsets inside comments and strings', () => {
    const text = 'a { /* c */ content: "s" }'

    expect(isCssOffsetProtected(text, text.indexOf('c */'))).toBe(true)
    expect(isCssOffsetProtected(text, text.indexOf('s"'))).toBe(true)
    expect(isCssOffsetProtected(text, text.indexOf('content'))).toBe(false)
  })

  it('treats // as a line comment only when enabled and outside parentheses', () => {
    const text = 'a { b: url(//cdn/x.png); } // note\nc { d: e }'
    const ranges = (lineComments: boolean) =>
      scanCss(text, { lineComments }).protectedRanges.map(({ start, end }) =>
        text.slice(start, end),
      )

    expect(ranges(false)).toEqual([])
    expect(ranges(true)).toEqual(['// note'])
    expect(isCssOffsetProtected(text, text.indexOf('note'), true)).toBe(true)
    expect(isCssOffsetProtected(text, text.indexOf('cdn'), true)).toBe(false)
  })
})

describe('CSS structure walk', () => {
  it('tracks blocks, the current statement, and open functions', () => {
    const text = '@media (x) { a { /* { */ color: rgb(1, calc(2'
    const state = walkCssStructure(text)

    expect(state.blocks).toEqual([{ atRuleName: '@media', kind: 'group' }, { kind: 'rule' }])
    expect(state.statement.trim()).toBe('color: rgb(1, calc(2')
    expect(text.slice(state.statementStart).trim()).toBe('/* { */ color: rgb(1, calc(2')
    expect(state.functions).toEqual(['rgb', 'calc'])
  })

  it('classifies keyframes and descriptor blocks', () => {
    expect(walkCssStructure('@-webkit-keyframes x { from {').blocks).toEqual([
      { atRuleName: '@-webkit-keyframes', kind: 'keyframes' },
      { kind: 'rule' },
    ])
    expect(walkCssStructure('@font-face {').blocks).toEqual([
      { atRuleName: '@font-face', kind: 'descriptor' },
    ])
  })

  it('passes the state before each character to the callback', () => {
    const depths: number[] = []

    walkCssStructure('a { b {} }', {
      onCode: (character, _offset, state) => {
        if (character === '{' || character === '}') {
          depths.push(state.blocks.length)
        }
      },
    })

    expect(depths).toEqual([0, 1, 2, 1])
  })
})
