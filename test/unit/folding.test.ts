import { describe, expect, it } from 'vitest'
import { TextDocument } from 'vscode-languageserver-textdocument'

import { getCssFoldingRanges } from '../../src/css/folding'
import { analyzeTemplates, findTemplate } from '../../src/template/locate'
import { virtualCssFor } from './helpers'

function getRanges(source: string, staticCssAnchor: string) {
  const template = findTemplate(source, source.indexOf(staticCssAnchor), 'typescriptreact')

  if (!template) {
    throw new Error('Expected a recognized CSS template')
  }

  const document = TextDocument.create('test:source', 'typescriptreact', 1, source)

  return getCssFoldingRanges(virtualCssFor(template), (offset) => document.positionAt(offset).line)
}

function lineRanges(source: string, staticCssAnchor: string) {
  return getRanges(source, staticCssAnchor).map((range) => [range.start, range.end])
}

describe('CSS folding', () => {
  it('returns nested ranges for multiline CSS blocks, keeping the closing brace visible', () => {
    const source = [
      "import styled from 'styled-components'",
      'const Panel = styled.section`',
      '  h2 {',
      '    color: red;',
      '    @media (min-width: 48rem) {',
      '      color: blue;',
      '    }',
      '  }',
      '`',
    ].join('\n')

    expect(lineRanges(source, 'color: red')).toEqual([
      [2, 6],
      [4, 5],
    ])
  })

  it('returns ranges for multiline keyframe steps', () => {
    const source = [
      "import { keyframes } from 'styled-components'",
      'const fade = keyframes`',
      '  from {',
      '    opacity: 0;',
      '  }',
      '  to {',
      '    opacity: 1;',
      '  }',
      '`',
    ].join('\n')

    expect(lineRanges(source, 'opacity: 0')).toEqual([
      [2, 3],
      [5, 6],
    ])
  })

  it('ignores braces in interpolations, comments, and CSS strings', () => {
    const source = [
      "import styled from 'styled-components'",
      'const Panel = styled.section`',
      '  h2 {',
      '    content: "}";',
      '    /* { */',
      '    color: ${theme => theme.colors.primary};',
      '  }',
      '`',
    ].join('\n')

    expect(lineRanges(source, 'content:')).toEqual([[2, 5]])
  })

  it('keeps source lines for rules after a multi-line interpolation', () => {
    const source = [
      "import styled from 'styled-components'",
      'const Panel = styled.section`',
      '  ${(props) =>',
      '    props.mixin}',
      '  h2 {',
      '    color: red;',
      '  }',
      '`',
    ].join('\n')

    expect(lineRanges(source, 'color: red')).toEqual([[4, 5]])
  })

  it('folds a nested @layer from its opening line to its last body line', () => {
    const source = [
      "import styled from 'styled-components'",
      'const Panel = styled.section`',
      '  @layer utilities {',
      '    color: red;',
      '  }',
      '`',
    ].join('\n')

    expect(lineRanges(source, 'color: red')).toEqual([[2, 3]])
  })

  it('maps folding ranges without rescanning the document for every range', () => {
    const block = (index: number) =>
      [`const P${index} = styled.div\``, '  h2 {', '    color: red;', '  }', '`', ''].join('\n')
    const source = [
      "import styled from 'styled-components'",
      ...Array.from({ length: 1000 }, (_, index) => block(index)),
    ].join('\n')
    const document = TextDocument.create('test:source', 'typescriptreact', 1, source)
    const templates = analyzeTemplates(source, 'typescriptreact') ?? []
    const startedAt = performance.now()
    const ranges = templates.flatMap((template) =>
      getCssFoldingRanges(virtualCssFor(template), (offset) => document.positionAt(offset).line),
    )

    expect(ranges).toHaveLength(1000)
    expect(performance.now() - startedAt).toBeLessThan(200)
  })

  it('folds multiline comments', () => {
    const source = [
      "import styled from 'styled-components'",
      'const Panel = styled.section`',
      '  /*',
      '   * note',
      '   */',
      '  color: red;',
      '`',
    ].join('\n')

    expect(getRanges(source, 'color')).toEqual([{ end: 4, kind: 'comment', start: 2 }])
  })
})
