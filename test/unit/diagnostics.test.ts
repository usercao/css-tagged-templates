import { describe, expect, it, vi } from 'vitest'
import {
  getCSSLanguageService,
  type Diagnostic as CssDiagnostic,
  type LanguageService,
} from 'vscode-css-languageservice'

import { getMappedCssDiagnostics } from '../../src/css/diagnostics'
import {
  getVirtualCssDocument,
  mapTemplateRangeToVirtualCssRange,
  type VirtualCssDocument,
} from '../../src/css/virtualDocument'
import { analyzeTemplates } from '../../src/template/locate'
import { virtualCssFor, templateAt } from './helpers'

const cssLanguageService = getCSSLanguageService()

function styledSource(css: string): string {
  return [
    "import styled from 'styled-components'",
    'const Panel = styled.div`',
    `  ${css}`,
    '`',
  ].join('\n')
}

function cssDiagnostic(
  virtualCss: VirtualCssDocument,
  start: number,
  end: number,
  message: string,
): CssDiagnostic {
  return {
    code: 'test-diagnostic',
    message,
    range: {
      start: virtualCss.document.positionAt(start),
      end: virtualCss.document.positionAt(end),
    },
    severity: 1,
    source: 'css',
  }
}

describe('CSS diagnostics', () => {
  it('validates templates with the same CSS once and maps each to its own position', () => {
    const source = [
      "import styled from 'styled-components'",
      'const A = styled.div`colro: red;`',
      'const B = styled.span`colro: red;`',
    ].join('\n')
    const templates = analyzeTemplates(source, 'typescriptreact') ?? []
    const [first, second] = templates.map((template) => getVirtualCssDocument(template))
    const doValidation = vi.spyOn(cssLanguageService, 'doValidation')

    try {
      const ranges = [first, second].map((virtualCss) =>
        getMappedCssDiagnostics(cssLanguageService, virtualCss).map(({ range }) =>
          source.slice(range.start, range.end),
        ),
      )
      const starts = [first, second].map(
        (virtualCss) => getMappedCssDiagnostics(cssLanguageService, virtualCss)[0].range.start,
      )

      expect(templates).toHaveLength(2)
      expect(first.document).toBe(second.document)
      expect(doValidation).toHaveBeenCalledTimes(1)
      expect(ranges).toEqual([['colro'], ['colro']])
      expect(starts).toEqual([source.indexOf('colro'), source.lastIndexOf('colro')])
    } finally {
      doValidation.mockRestore()
    }
  })

  it('maps CSS Language Service diagnostics from static template text back to the host document', () => {
    const source = styledSource('colro: red;')
    const template = templateAt(source, 'colro')
    const diagnostics = getMappedCssDiagnostics(cssLanguageService, virtualCssFor(template))

    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0].diagnostic.code).toBe('unknownProperties')
    expect(source.slice(diagnostics[0].range.start, diagnostics[0].range.end)).toBe('colro')
  })

  it('keeps diagnostics after an interpolation when their complete range is static', () => {
    const source = styledSource('color: ${theme.accent};\n  colro: red;')
    const template = templateAt(source, 'colro')
    const diagnostics = getMappedCssDiagnostics(cssLanguageService, virtualCssFor(template))

    expect(diagnostics).toHaveLength(1)
    expect(source.slice(diagnostics[0].range.start, diagnostics[0].range.end)).toBe('colro')
  })

  it('retains a static empty-value diagnostic that does not follow an interpolation', () => {
    const source = styledSource('color: ;')
    const template = templateAt(source, 'color')
    const diagnostics = getMappedCssDiagnostics(cssLanguageService, virtualCssFor(template))

    expect(diagnostics).toHaveLength(1)
    expect(diagnostics[0].diagnostic.code).toBe('css-propertyvalueexpected')
    expect(source.slice(diagnostics[0].range.start, diagnostics[0].range.end)).toBe(';')
  })

  it('maps missing-semicolon and unclosed-value diagnostics from static CSS', () => {
    const missingSemicolonSource = styledSource('color: red\n  background: blue;')
    const missingSemicolonTemplate = templateAt(missingSemicolonSource, 'color')
    const missingSemicolonDiagnostics = getMappedCssDiagnostics(
      cssLanguageService,
      virtualCssFor(missingSemicolonTemplate),
    )
    const unclosedValueSource = styledSource('color: rgb(1, 2, 3;')
    const unclosedValueTemplate = templateAt(unclosedValueSource, 'color')
    const unclosedValueDiagnostics = getMappedCssDiagnostics(
      cssLanguageService,
      virtualCssFor(unclosedValueTemplate),
    )

    expect(
      missingSemicolonDiagnostics.some(
        (diagnostic) => diagnostic.diagnostic.code === 'css-semicolonexpected',
      ),
    ).toBe(true)
    expect(
      missingSemicolonDiagnostics.some(
        (diagnostic) =>
          missingSemicolonSource.slice(diagnostic.range.start, diagnostic.range.end) === ':',
      ),
    ).toBe(true)
    expect(unclosedValueDiagnostics).toHaveLength(1)
    expect(unclosedValueDiagnostics[0].diagnostic.code).toBe('css-rparentexpected')
    expect(
      unclosedValueSource.slice(
        unclosedValueDiagnostics[0].range.start,
        unclosedValueDiagnostics[0].range.end,
      ),
    ).toBe(';')
  })

  it('preserves static diagnostics inside nested rules and keyframes', () => {
    const nestedSource = styledSource('&:hover {\n    colro: red;\n  }')
    const nestedTemplate = templateAt(nestedSource, 'colro')
    const keyframesSource = [
      "import { keyframes } from 'styled-components'",
      'const fade = keyframes`',
      '  from { opacity: rgb(1, 2, 3; }',
      '`',
    ].join('\n')
    const keyframesTemplate = templateAt(keyframesSource, 'opacity')

    const nestedDiagnostics = getMappedCssDiagnostics(
      cssLanguageService,
      virtualCssFor(nestedTemplate),
    )
    const keyframesDiagnostics = getMappedCssDiagnostics(
      cssLanguageService,
      virtualCssFor(keyframesTemplate),
    )

    expect(nestedDiagnostics).toHaveLength(1)
    expect(
      nestedSource.slice(nestedDiagnostics[0].range.start, nestedDiagnostics[0].range.end),
    ).toBe('colro')
    expect(keyframesDiagnostics).toHaveLength(1)
    expect(keyframesDiagnostics[0].diagnostic.code).toBe('css-rparentexpected')
    expect(
      keyframesSource.slice(keyframesDiagnostics[0].range.start, keyframesDiagnostics[0].range.end),
    ).toBe(';')
  })

  it('rejects diagnostics that touch interpolations or synthetic wrappers', () => {
    const source = styledSource('color: ${theme.accent};\n  display: grid;')
    const template = templateAt(source, 'display')
    const virtualCss = virtualCssFor(template)
    const interpolation = template.interpolations[0]
    const displayStart = virtualCss.prefixLength + template.maskedBody.indexOf('display')
    const diagnostics = [
      cssDiagnostic(virtualCss, virtualCss.prefixLength - 1, virtualCss.prefixLength, 'prefix'),
      cssDiagnostic(
        virtualCss,
        virtualCss.prefixLength + interpolation.start,
        virtualCss.prefixLength + interpolation.end,
        'interpolation',
      ),
      cssDiagnostic(
        virtualCss,
        virtualCss.prefixLength + template.maskedBody.length,
        virtualCss.prefixLength + template.maskedBody.length + 1,
        'suffix',
      ),
      cssDiagnostic(virtualCss, displayStart, displayStart + 'display'.length, 'static'),
    ]
    const service: LanguageService = {
      ...cssLanguageService,
      doValidation: () => diagnostics,
      parseStylesheet: () => ({}),
    }

    const mapped = getMappedCssDiagnostics(service, virtualCss)

    expect(mapped).toHaveLength(1)
    expect(mapped[0].diagnostic.message).toBe('static')
    expect(source.slice(mapped[0].range.start, mapped[0].range.end)).toBe('display')
  })

  it('only maps non-empty static host ranges back into virtual CSS', () => {
    const source = styledSource('color: ${theme.accent};\n  display: grid;')
    const template = templateAt(source, 'display')
    const virtualCss = virtualCssFor(template)
    const displayStart = source.indexOf('display')
    const interpolation = template.interpolations[0]

    const mapped = mapTemplateRangeToVirtualCssRange(
      { start: displayStart, end: displayStart + 'display'.length },
      virtualCss,
    )

    expect(mapped).toBeDefined()
    expect(virtualCss.document.getText(mapped)).toBe('display')
    expect(
      mapTemplateRangeToVirtualCssRange(
        {
          start: template.bodyStart + interpolation.start,
          end: template.bodyStart + interpolation.end,
        },
        virtualCss,
      ),
    ).toBeUndefined()
    expect(
      mapTemplateRangeToVirtualCssRange({ start: displayStart, end: displayStart }, virtualCss),
    ).toBeUndefined()
  })
})

describe('CSS diagnostics cache', () => {
  it('validates a virtual document once for diagnostics and quick fixes', () => {
    const source = styledSource('colro: red;')
    const template = templateAt(source, 'colro')
    const virtualCss = virtualCssFor(template)
    let validations = 0
    const service: LanguageService = {
      ...cssLanguageService,
      doValidation: (...args) => {
        validations += 1
        return cssLanguageService.doValidation(...args)
      },
    }

    const first = getMappedCssDiagnostics(service, virtualCss)
    const second = getMappedCssDiagnostics(service, virtualCss)

    expect(second).toBe(first)
    expect(validations).toBe(1)
  })
})
