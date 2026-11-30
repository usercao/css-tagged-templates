import { describe, expect, it } from 'vitest'
import {
  getCSSLanguageService,
  type ColorInformation as CssColorInformation,
  type ColorPresentation as CssColorPresentation,
  type LanguageService,
} from 'vscode-css-languageservice'

import {
  getMappedCssColorPresentations,
  getMappedCssColors,
  mapVirtualCssColorPresentation,
} from '../../src/css/colors'
import type { VirtualCssDocument } from '../../src/css/virtualDocument'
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

function colorInformation(
  virtualCss: VirtualCssDocument,
  start: number,
  end: number,
): CssColorInformation {
  return {
    color: { alpha: 1, blue: 0, green: 0, red: 1 },
    range: {
      start: virtualCss.document.positionAt(start),
      end: virtualCss.document.positionAt(end),
    },
  }
}

describe('CSS colors', () => {
  it('maps static hex, alpha, named, and gradient colors while excluding interpolations, comments, and strings', () => {
    const source = styledSource(
      [
        'color: #176b5b;',
        '  outline-color: rgba(23, 107, 91, 0.5);',
        '  border-color: rebeccapurple;',
        '  background: linear-gradient(#fff, hsl(160 45% 26%));',
        '  /* #ff0000 */',
        '  content: "#00ff00";',
        '  color: ${theme.accent};',
      ].join('\n  '),
    )
    const template = templateAt(source, '#176b5b')
    const colors = getMappedCssColors(cssLanguageService, virtualCssFor(template))

    expect(colors.map((color) => source.slice(color.range.start, color.range.end))).toEqual([
      '#176b5b',
      'rgba(23, 107, 91, 0.5)',
      'rebeccapurple',
      '#fff',
      'hsl(160 45% 26%)',
    ])
    expect(
      colors.find(
        (color) => source.slice(color.range.start, color.range.end) === 'rgba(23, 107, 91, 0.5)',
      )?.color.alpha,
    ).toBe(0.5)
  })

  it('maps CSS Language Service color presentations back to the named source color', () => {
    const source = styledSource('color: rebeccapurple;')
    const template = templateAt(source, 'rebeccapurple')
    const virtualCss = virtualCssFor(template)
    const namedColor = getMappedCssColors(cssLanguageService, virtualCss)[0]
    const presentations = getMappedCssColorPresentations(
      cssLanguageService,
      namedColor.color,
      namedColor.range,
      virtualCss,
    )

    expect(presentations.map((presentation) => presentation.label)).toEqual(
      expect.arrayContaining([
        'rgb(102, 51, 153)',
        '#663399',
        'hsl(270, 50%, 40%)',
        'rebeccapurple',
      ]),
    )
    expect(
      presentations.every(
        (presentation) =>
          source.slice(presentation.textEdit.range.start, presentation.textEdit.range.end) ===
          'rebeccapurple',
      ),
    ).toBe(true)
  })

  it('only adds a named-color presentation for an opaque exact RGB match', () => {
    const source = styledSource('color: rgba(102, 51, 153, 0.5);')
    const template = templateAt(source, 'rgba')
    const virtualCss = virtualCssFor(template)
    const alphaColor = getMappedCssColors(cssLanguageService, virtualCss)[0]
    const presentations = getMappedCssColorPresentations(
      cssLanguageService,
      alphaColor.color,
      alphaColor.range,
      virtualCss,
    )

    expect(presentations.map((presentation) => presentation.label)).not.toContain('rebeccapurple')
  })

  it('does not round a near-match RGB color into a named-color presentation', () => {
    const source = styledSource('color: rgb(102.1, 51, 153);')
    const template = templateAt(source, 'rgb')
    const virtualCss = virtualCssFor(template)
    const color = getMappedCssColors(cssLanguageService, virtualCss)[0]
    const presentations = getMappedCssColorPresentations(
      cssLanguageService,
      color.color,
      color.range,
      virtualCss,
    )

    expect(presentations.map((presentation) => presentation.label)).not.toContain('rebeccapurple')
  })

  it('rejects color information and presentations that touch comments, strings, interpolations, or wrappers', () => {
    const source = styledSource(
      [
        'color: #176b5b;',
        '  /* #ff0000 */',
        '  content: "#00ff00";',
        '  color: ${theme.accent};',
      ].join('\n  '),
    )
    const template = templateAt(source, '#176b5b')
    const virtualCss = virtualCssFor(template)
    const staticStart = virtualCss.prefixLength + template.maskedBody.indexOf('#176b5b')
    const commentStart = virtualCss.prefixLength + template.maskedBody.indexOf('#ff0000')
    const stringStart = virtualCss.prefixLength + template.maskedBody.indexOf('#00ff00')
    const interpolation = template.interpolations[0]
    const service: LanguageService = {
      ...cssLanguageService,
      findDocumentColors: () => [
        colorInformation(virtualCss, staticStart, staticStart + '#176b5b'.length),
        colorInformation(virtualCss, commentStart, commentStart + '#ff0000'.length),
        colorInformation(virtualCss, stringStart, stringStart + '#00ff00'.length),
        colorInformation(
          virtualCss,
          virtualCss.prefixLength + interpolation.start,
          virtualCss.prefixLength + interpolation.end,
        ),
        colorInformation(virtualCss, virtualCss.prefixLength - 1, virtualCss.prefixLength),
      ],
      parseStylesheet: () => ({}),
    }
    const colors = getMappedCssColors(service, virtualCss)
    const unsafePresentation: CssColorPresentation = {
      label: 'unsafe',
      textEdit: {
        newText: '#ff0000',
        range: colorInformation(virtualCss, commentStart, commentStart + '#ff0000'.length).range,
      },
    }

    expect(colors).toHaveLength(1)
    expect(source.slice(colors[0].range.start, colors[0].range.end)).toBe('#176b5b')
    expect(mapVirtualCssColorPresentation(unsafePresentation, virtualCss)).toEqual([])
  })
})

// Color families from vscode-styled-components' color parsing tests.
describe('CSS color formats', () => {
  const colorsIn = (value: string) => {
    const template = templateAt(styledSource(`color: ${value};`), 'color:')

    return getMappedCssColors(cssLanguageService, virtualCssFor(template))
  }
  const bytes = ({ alpha, blue, green, red }: CssColorInformation['color']) => [
    Math.round(red * 255),
    Math.round(green * 255),
    Math.round(blue * 255),
    alpha,
  ]

  it.each([
    ['#f0a', [255, 0, 170, 1]],
    ['#F0A8', [255, 0, 170, 0x88 / 255]],
    ['#ff0099', [255, 0, 153, 1]],
    ['#FF009980', [255, 0, 153, 0x80 / 255]],
    ['rgb(255, 0, 153)', [255, 0, 153, 1]],
    ['rgb(255,0,153)', [255, 0, 153, 1]],
    ['rgba(255, 0, 153, 0.5)', [255, 0, 153, 0.5]],
    ['rgba(255, 0, 153, .25)', [255, 0, 153, 0.25]],
    ['rgba(255, 0, 153, 50%)', [255, 0, 153, 0.5]],
    ['rgb(255, 0, 153, 0.5)', [255, 0, 153, 0.5]],
    ['rgb(255 0 153)', [255, 0, 153, 1]],
    ['rgb(255 0 153 / 50%)', [255, 0, 153, 0.5]],
    ['rgb(255 0 153/0.5)', [255, 0, 153, 0.5]],
    ['rgb(100% 0% 60%)', [255, 0, 153, 1]],
    ['RGB(255 0 153)', [255, 0, 153, 1]],
    ['RGBA(255, 0, 153, 0.5)', [255, 0, 153, 0.5]],
    ['hsl(220, 30%, 10%)', [18, 23, 33, 1]],
    ['hsla(220, 30%, 10%, 0.5)', [18, 23, 33, 0.5]],
    ['hsl(220 30% 95%)', [238, 241, 246, 1]],
    ['hsl(220 30% 95% / 0.5)', [238, 241, 246, 0.5]],
    ['hsl(120deg 100% 50%)', [0, 255, 0, 1]],
    ['hsl(-120, 100%, 50%)', [0, 0, 255, 1]],
    ['HSL(0, 100%, 50%)', [255, 0, 0, 1]],
    ['hsl(0.5turn 50% 50%)', [64, 191, 191, 1]],
    ['hsl(200grad, 50%, 50%)', [64, 191, 191, 1]],
    ['hwb(120 0% 0%)', [0, 255, 0, 1]],
    ['hwb(0.5turn 20% 30%)', [51, 179, 179, 1]],
    ['hwb(0 80% 80%)', [128, 128, 128, 1]],
    ['lab(0 0 0)', [0, 0, 0, 1]],
    ['lab(100 0 0)', [255, 255, 255, 1]],
    ['oklch(0 0 0)', [0, 0, 0, 1]],
    ['rebeccapurple', [102, 51, 153, 1]],
    ['mediumpurple', [147, 112, 219, 1]],
    ['palevioletred', [219, 112, 147, 1]],
    ['MediumPurple', [147, 112, 219, 1]],
  ])('shows a swatch for %s', (value, expected) => {
    const colors = colorsIn(value)

    expect(colors).toHaveLength(1)
    bytes(colors[0].color).forEach((channel, index) => {
      expect(channel).toBeCloseTo(expected[index], index === 3 ? 2 : 0)
    })
  })

  it.each([
    'lab(50 20 -30)',
    'lab(50 20 30 / 0.5)',
    'lch(50% 40% 270deg)',
    'oklab(0.7 -0.2 0.1)',
    'oklab(70% -50% 25% / 50%)',
    'oklch(0.7 0.3 150)',
    'oklch(0.7 0.1 0.5turn)',
  ])('shows a swatch for the wide-gamut color %s', (value) => {
    expect(colorsIn(value)).toHaveLength(1)
  })

  it.each([
    '#fffff',
    '#ff00001',
    '#ff',
    'rgb(255, 0 153)',
    'rgb(255 0, 153)',
    'rgb(300, 0, 0)',
    'rgba(255, 0, 153, 1.5)',
    'rgb(255 0)',
    'hsl(220, 30% 10%)',
    'hsl(220, 120%, 50%)',
    'hsl(220 30%)',
    'hwb(50% 50% 50%)',
    'lab(150 0 0)',
    'lch(50 100)',
    'oklab(1.5 0 0)',
    'toString',
    'constructor',
  ])('shows no swatch for %s', (value) => {
    expect(colorsIn(value)).toEqual([])
  })
})
