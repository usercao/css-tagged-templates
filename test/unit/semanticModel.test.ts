import { describe, expect, it } from 'vitest'

import { getMappedCssDiagnostics } from '../../src/css/diagnostics'
import { fillInterpolations } from '../../src/css/placeholders'
import { getLanguageService, isSassOnlyCompletion } from '../../src/css/service'
import { createVirtualCssText } from '../../src/css/virtualDocument'
import type { Template } from '../../src/template/types'
import { templateAt, virtualCssFor } from './helpers'

function diagnosticCodes(template: Template): string[] {
  return getMappedCssDiagnostics(getLanguageService(template.dialect), virtualCssFor(template)).map(
    ({ diagnostic }) => String(diagnostic.code),
  )
}

const styled = (lines: readonly string[]) =>
  ["import styled from 'styled-components'", 'const Panel = styled.div`', ...lines, '`'].join('\n')

describe('template kinds and dialects', () => {
  it('derives the template kind from the tag and the dialect from the library', () => {
    const source = [
      "import styled, { createGlobalStyle, keyframes } from 'styled-components'",
      "import { css } from '@yak/react'",
      'const A = styled.div`color: red;`',
      'const B = createGlobalStyle`body { margin: 0; }`',
      'const C = keyframes`from { opacity: 0; }`',
      'const D = css`color: blue;`',
    ].join('\n')

    expect(templateAt(source, 'color: red')).toMatchObject({
      dialect: 'scss',
      kind: 'declarations',
    })
    expect(templateAt(source, 'margin')).toMatchObject({ dialect: 'scss', kind: 'stylesheet' })
    expect(templateAt(source, 'opacity')).toMatchObject({ dialect: 'scss', kind: 'keyframes' })
    expect(templateAt(source, 'color: blue')).toMatchObject({
      dialect: 'css',
      kind: 'declarations',
    })
  })

  it('embeds global styles as a stylesheet without a wrapping rule', () => {
    const source = [
      "import { createGlobalStyle } from 'styled-components'",
      'const Global = createGlobalStyle`body { margin: 0; }`',
    ].join('\n')

    expect(createVirtualCssText(templateAt(source, 'margin'))).toEqual({
      prefixLength: 0,
      text: 'body { margin: 0; }',
    })
  })

  it('accepts stylis line comments in SCSS-dialect templates only', () => {
    const lines = ['  // note', '  color: red;']
    const yakSource = styled(lines).replace(
      "import styled from 'styled-components'",
      "import { styled } from '@yak/react'",
    )

    expect(diagnosticCodes(templateAt(styled(lines), 'color'))).toEqual([])
    expect(diagnosticCodes(templateAt(yakSource, 'color'))).not.toEqual([])
  })

  it('filters Sass-only completions but keeps CSS ones', () => {
    expect(isSassOnlyCompletion({ kind: 3, label: 'lighten' })).toBe(true)
    expect(isSassOnlyCompletion({ kind: 14, label: '@mixin' })).toBe(true)
    expect(isSassOnlyCompletion({ kind: 10, label: 'color' })).toBe(false)
  })
})

describe('interpolation placeholders', () => {
  it('chooses a placeholder that keeps the surrounding CSS valid', () => {
    const source = styled([
      '  ${prop}: red;',
      '  color: ${value};',
      '  width: ${size}px;',
      '  border-color: #${hex};',
      '  ${mixin};',
      '  ${Child}:hover {',
      '    content: "${text}";',
      '  }',
      '  @media ${query} {',
      '    color: red;',
      '  }',
    ])
    const filled = fillInterpolations(templateAt(source, 'color'))

    expect(filled).toContain('  --_____: red;')
    expect(filled).toContain('  color: ________;')
    expect(filled).toContain('  width: 0000000px;')
    expect(filled).toContain('  border-color: #000   ;')
    expect(filled).toContain('  --___:_;;')
    expect(filled).toContain('  ________:hover {')
    expect(filled).toContain('content: "_______";')
    expect(filled).toContain('  @media (____:_) {')
    expect(filled).toHaveLength(templateAt(source, 'color').maskedBody.length)
  })

  it('writes placeholders over the line breaks inside multiline interpolations', () => {
    const source = styled(['  ${(props) =>', '    props.mixin}', '  color: red;'])
    const template = templateAt(source, 'color')
    const filled = fillInterpolations(template)
    const interpolation = template.interpolations[0]

    expect(filled).toHaveLength(template.maskedBody.length)
    expect(filled.slice(interpolation.start, interpolation.end)).toMatch(/^--_+:_;$/)
  })

  it('reports no structural errors around interpolations', () => {
    const source = styled(['  ${prop}: red;', '  color: ${value};', '  ${mixin}', '  margin: 0;'])

    expect(diagnosticCodes(templateAt(source, 'margin'))).toEqual([])
  })
})
