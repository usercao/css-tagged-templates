import { describe, expect, it } from 'vitest'

import { getMappedCssDiagnostics } from '../../src/css/diagnostics'
import { getLanguageService } from '../../src/css/service'
import { analyzeTemplates } from '../../src/template/locate'
import { virtualCssFor } from './helpers'

/**
 * Scenarios from typescript-styled-plugin's "no false error" tests. Each template holds a
 * misspelled `colr` control after the interpolations, which must be the only diagnostic: it proves
 * that nothing is reported falsely and that parsing really continued past every placeholder.
 */
const imports = "import styled, { createGlobalStyle, css, keyframes } from 'styled-components'"

function analyze(body: string) {
  const source = `${imports}\n${body}`

  return (analyzeTemplates(source, 'typescriptreact') ?? []).map((template) => {
    const virtualCss = virtualCssFor(template)
    const languageService = getLanguageService(template.dialect)

    return {
      diagnostics: getMappedCssDiagnostics(languageService, virtualCss),
      languageService,
      source,
      template,
      virtualCss,
    }
  })
}

function diagnose(body: string) {
  return analyze(body).flatMap(({ diagnostics, source }) =>
    diagnostics.map(
      ({ diagnostic, range }) => `${diagnostic.code}: ${source.slice(range.start, range.end)}`,
    ),
  )
}

const control = ['unknownProperties: colr']
const styledTemplate = (...lines: string[]) =>
  ['const A = styled.div`', ...lines, '  colr: red;', '`'].join('\n')
const cssTemplate = (...lines: string[]) =>
  ['const q = css`', ...lines, '  colr: red;', '`'].join('\n')

describe('placeholders report no false diagnostics', () => {
  it.each([
    ['an empty template', 'const q = css``\n' + cssTemplate()],
    ['a nested ruleset', cssTemplate('  &:hover { border: 1px solid black; }')],
    ['a placeholder in a value', cssTemplate('  color: ${"red"};')],
    ['a mixin followed by a semicolon (#22)', cssTemplate('  ${mixin};', '  color: blue;')],
    [
      'a mixin followed by spaced semicolons (#22)',
      cssTemplate('  ${mixin}   ;', '  color: blue;'),
    ],
    [
      'a mixin followed by repeated semicolons (#22)',
      cssTemplate('  ${mixin};;; ;; ;', '  color: blue;'),
    ],
    [
      'a mixin starting a single-line template (#22)',
      'const q = css`${mixin}; color: blue; colr: red;`',
    ],
    ['a selector placeholder (#30)', cssTemplate('  ${"button"} { color: red; }')],
    [
      'a complex selector placeholder (#30)',
      cssTemplate(
        '  display: flex;',
        '  ${fullWidth()};',
        '',
        '  ${Button} {',
        '    width: 100%;',
        '    &:not(:first-child):not(:last-child) {',
        '      margin-left: 0;',
        '    }',
        '  }',
      ),
    ],
    ['a selector part (#39)', cssTemplate('  & > ${Content} { margin-left: 1px; }')],
    [
      'placeholders in multiple selectors (#39)',
      cssTemplate(
        "  & > ${'content'} {",
        '    color: red;',
        '  }',
        "  & > ${'nav'} {",
        '    margin-left: ${1};',
        '  }',
      ),
    ],
    [
      'a value on the next line (#44)',
      cssTemplate('  color:', "    ${'transparent'};", '  border-bottom: 1px;'),
    ],
    [
      'a multi-line value placeholder (#44)',
      cssTemplate(
        '  border-right: 3px solid',
        '    ${({ active }) =>',
        "      active ? 'yellow' : 'transparent'};",
        '  border-bottom: 1px solid rgba(255, 255, 255, 0.5);',
        '  &:not([href]):not([tabindex]) {',
        '    color: white;',
        '  }',
      ),
    ],
    ['a value followed by a unit (#48)', cssTemplate('  width: ${width}%;')],
    ['a hex color placeholder', cssTemplate('  color: #${hex};')],
    ['a declaration name (#52)', cssTemplate("  ${'width'}: 1px;")],
    [
      'dynamic declaration names and values (#25)',
      styledTemplate(
        '  ${varName}: ${value};',
        '  --${varName}: ${value};',
        '  --theme-${varName}: ${value};',
        '  --${varName}-${varName}: ${value};',
        '  color: red; --${varName}: ${value};',
        '  --føø-${varName}: ${value};',
        '  :root { --${varName}: ${value}; }',
      ),
    ],
    ['a selector list (#59)', cssTemplate("  ${'a'}, ${'button'} {", '    width: 1px;', '  }')],
    [
      'a mixin inside a nested rule (#54)',
      cssTemplate(
        '  &.buu-foo {',
        "    ${'baseShape'};",
        '    &.active {',
        '      font-size: 2rem;',
        '    }',
        '  }',
      ),
    ],
    [
      'adjacent placeholders (#62)',
      cssTemplate('  margin: ${m1} ${m2};', '  padding: ${m1}${m2};'),
    ],
    ['a contextual selector (#71)', cssTemplate('  html.test & {', '    display: none;', '  }')],
    [
      'a placeholder in a contextual selector (#71)',
      cssTemplate('  ${Flip}:hover & {', '    transform: rotateY(180deg);', '  }'),
    ],
    [
      'an attribute selector before a contextual "&" (#67)',
      cssTemplate('  ${Other}:not([value=""]) + & {', '    color: red;', '  }'),
    ],
    [
      'a contextual selector list (#67)',
      cssTemplate('  ${Other} + &,', '  ${Other}:not([value=""]) + & {', '    color: red;', '  }'),
    ],
    [
      'a rule whose only content is a placeholder (#50)',
      cssTemplate(
        '  :nth-of-type(1) {',
        '    ${true ? "display: initial" : "display: hidden"}',
        '  }',
      ),
    ],
    [
      'a placeholder rule after a value placeholder (#74)',
      cssTemplate(
        '  color: ${(p) => p.c};',
        '  ${Item}:hover & {',
        '    text-decoration: underline;',
        '  }',
      ),
    ],
    ['a child selector (#75)', cssTemplate('  > ${Item}:hover {', '    color: red;', '  }')],
    [
      'newer properties (#95, #53)',
      cssTemplate(
        '  scrollbar-width: thin;',
        '  scrollbar-color: red blue;',
        '  scroll-snap-align: start;',
      ),
    ],
    [
      'nested templates in interpolations',
      cssTemplate(
        '  ${styles.active}',
        '  &:hover {',
        '    ${css`background: ${({ tone }) => tone};`}',
        '  }',
      ),
    ],
    [
      'a mixin after a declaration on the same line',
      styledTemplate('  color: red; ${mixin}', '  margin: 0;'),
    ],
    ['a mixin as the only content of an inline rule', styledTemplate('  &:hover { ${mixin} }')],
    ['two mixins on one line', styledTemplate('  ${a} ${b}', '  margin: 0;')],
    [
      'placeholders joined to property names',
      styledTemplate(
        '  padding-${side}: 4px;',
        '  border-${side}-color: red;',
        '  ${side}-top: 0;',
        '  ${side}-width: 1px;',
      ),
    ],
    [
      'property name placeholders before a rule on the same line',
      styledTemplate(
        '  padding-${side}: 0; &:hover { color: red; }',
        '  ${side}-top: 0; &:focus { color: red; }',
        '  ${side}: 0; &:disabled { color: red; }',
      ),
    ],
    [
      'placeholders in at-rule conditions',
      styledTemplate(
        '  @media screen and ${query} { color: red; }',
        '  @media not all and ${query} { color: red; }',
        '  @media ${query} or ${query} { color: red; }',
        '  @supports ${query} { color: red; }',
        '  @supports not ${query} { color: red; }',
        '  @container card ${query} { color: red; }',
        '  /* note */ @media screen and ${query} { color: red; }',
        '  @media screen and',
        '    ${query} {',
        '    color: red;',
        '  }',
      ),
    ],
    [
      'value placeholders split over lines',
      styledTemplate(
        '  border:',
        '    ${a}',
        '    ${b};',
        '  grid-template-columns:',
        '    ${a}',
        '    ${b};',
      ),
    ],
    [
      'selector placeholders',
      styledTemplate(
        '  &.${cls}:hover { color: red; }',
        '  ${Child}:not(:last-child)',
        '  {',
        '    color: red;',
        '  }',
      ),
    ],
    [
      'a selector list of placeholders',
      styledTemplate('  ${Child}:hover,', '  ${Child}:focus {', '    color: red;', '  }'),
    ],
    [
      'a multi-line placeholder inside an unquoted url() (#13)',
      styledTemplate(
        '  &.editField {',
        '    background-image: url(${({ theme }) =>',
        '      base +',
        "      '/pencil.png'});",
        '  }',
      ),
    ],
    [
      'a multi-line placeholder inside a quoted url()',
      styledTemplate('  background: url("${', '    p.image', '  }");'),
    ],
    [
      'a multi-line placeholder inside a string',
      styledTemplate('  content: "${', '    p.label', '  }";', '  color: ${c};'),
    ],
    [
      'two multi-line placeholders inside a string',
      styledTemplate('  content: "${', '    a', '  } ${', '    b', '  }";'),
    ],
    [
      'a multi-line placeholder inside a line comment',
      styledTemplate('  // ${', '    a', '  } note'),
    ],
    ['a multi-line value placeholder', styledTemplate('  color: ${', '    a', '  }; margin: 0;')],
    [
      'placeholders inside url() after "#"',
      styledTemplate(
        '  fill: url(#${',
        '    id',
        '  });',
        '  fill: url(#${id}-grad);',
        '  mask: url(#${(p) => p.id}_mask);',
      ),
    ],
    [
      'a multi-line placeholder on its own line inside url()',
      styledTemplate('  background: url(', '    ${', '      a', '    }', '  );'),
    ],
    [
      'multi-line placeholders in @media preludes',
      styledTemplate(
        '  @media ${({ theme }) =>',
        '    theme.md} {',
        '    color: red;',
        '  }',
        '  @media (min-width: ${({ theme }) =>',
        '    theme.md}px) {',
        '    color: red;',
        '  }',
      ),
    ],
    [
      'a multi-line @keyframes name',
      styledTemplate('  @keyframes ${', '    a', '  } {', '    from { color: red; }', '  }'),
    ],
    [
      'a multi-line @container prelude',
      styledTemplate('  @container ${', '    a', '  } {', '    color: red;', '  }'),
    ],
    ['a multi-line @layer statement', styledTemplate('  @layer ${', '    a', '  };')],
    [
      'a multi-line property name',
      styledTemplate('  ${({ theme }) =>', '    theme.rtl ? "margin-left" : "margin-right"}: 4px;'),
    ],
    ['a multi-line custom property name', styledTemplate('  --v-${', '    a', '  }: 1px;')],
    [
      'nested @layer blocks',
      styledTemplate(
        '  @layer utilities { color: red; }',
        '  &:hover {',
        '    @layer framework.base { color: red; }',
        '  }',
        '  @layer {',
        '    color: red;',
        '  }',
        '  @layer /* base styles */ base {',
        '    color: red;',
        '  }',
      ),
    ],
    ['a stylis line comment', styledTemplate('  // comment', '  color: red;')],
  ])('for %s', (_name, body) => {
    expect(diagnose(body)).toEqual(control)
  })
})

describe('value-shaped css fragments', () => {
  it.each([
    ['a border value', 'const v = css`1px solid red`'],
    ['an animation value after a placeholder', 'const v = css`${fade} 1s linear`'],
    ['a multi-line animation value', 'const v = css`\n  spin 2s linear infinite\n`'],
    ['a background value with a url', 'const v = css`url(http://x/a.png) no-repeat`'],
    ['a keyword', 'const v = css`red`'],
    ['a unit after a placeholder', 'const v = css`${size}px`'],
    ['a single unknown name', 'const v = css`colr`'],
  ])('reports nothing for %s', (_name, body) => {
    expect(diagnose(body)).toEqual([])
  })

  it('still reports a value-shaped fragment with an unclosed function', () => {
    expect(diagnose('const v = css`rgba(0, 0, 0`')).not.toEqual([])
  })
})

describe('keyframes placeholders', () => {
  it.each([
    [
      'a placeholder percentage',
      'const f = keyframes`\n  ${a}% { opacity: 0; }\n  to { colr: red; }\n`',
    ],
    [
      'a placeholder property',
      'const f = keyframes`\n  from { ${prop}: 0; }\n  to { colr: red; }\n`',
    ],
    ['a mixin as a block body', 'const f = keyframes`\n  0% { ${mixin} }\n  to { colr: red; }\n`'],
    [
      'a nested @keyframes with placeholders',
      'const A = styled.div`\n  @keyframes fade { ${a}% { opacity: ${o}; } }\n  colr: red;\n`',
    ],
  ])('reports only the control for %s', (_name, body) => {
    expect(diagnose(body)).toEqual(control)
  })

  it('reports misspelled properties in every keyframes form', () => {
    const source = [
      'const f = keyframes`',
      '  0% { opacitty: 0; }',
      '  from { opacitty: 0; }',
      '  to { opacity: 1; }',
      '`',
      'const A = styled.div`',
      '  @keyframes fade { 100% { opacitty: 0; } }',
      '`',
      'const b = css`@keyframes fade { from { opacitty: 0; } }`',
      'const G = createGlobalStyle`@keyframes fade { to { opacitty: 0; } }`',
    ].join('\n')

    expect(diagnose(source)).toEqual(Array(5).fill('unknownProperties: opacitty'))
  })

  it('offers the rename fix for a misspelled keyframes property', () => {
    const [{ diagnostics, languageService, virtualCss }] = analyze(
      'const f = keyframes`from { opacitty: 0; }`',
    )
    const [{ diagnostic }] = diagnostics
    const actions = languageService.doCodeActions2(
      virtualCss.document,
      diagnostic.range,
      { diagnostics: [diagnostic] },
      languageService.parseStylesheet(virtualCss.document),
    )

    expect(actions.map((action) => action.title)).toContain("Rename to 'opacity'")
  })
})

describe('unbalanced brackets', () => {
  it.each([
    ['a stray closing brace after declarations', 'const A = styled.div`color: red; }`'],
    ['a lone closing brace', 'const A = styled.div`\n  }\n`'],
    [
      'a stray closing brace before a rule',
      'const A = styled.div`color: red; } a { color: blue; }`',
    ],
    ['a stray closing brace in a global style', 'const G = createGlobalStyle`a { color: red; }}`'],
  ])('reports %s on the brace itself', (_name, body) => {
    expect(diagnose(body)).toEqual(['css-ruleorselectorexpected: }'])
  })

  it.each([
    ['an unclosed rule', 'const A = styled.div`a { color: red;`', 'css-rcurlyexpected'],
    [
      'an unclosed function in a value fragment',
      'const v = css`rgba(0, 0, 0`',
      'css-rparentexpected',
    ],
  ])('reports %s at the end of the template', (_name, body, code) => {
    const [{ diagnostics, template }] = analyze(body)

    expect(diagnostics.map(({ diagnostic, range }) => [diagnostic.code, range])).toEqual([
      [code, { start: template.bodyEnd, end: template.bodyEnd }],
    ])
  })
})

describe('global style placeholders', () => {
  it('keeps rules with interpolated bodies quiet and still reports real empty rules', () => {
    const source = [
      'const G = createGlobalStyle`',
      '${outside}',
      'a { ${mixin} }',
      'b { /* } */ ${mixin} }',
      'c { content: "}"; }',
      'd {}',
      'e { colr: red; }',
      '`',
    ].join('\n')

    expect(diagnose(source)).toEqual(['emptyRules: d', 'unknownProperties: colr'])
  })

  it('reports a declaration directly inside a top-level @layer', () => {
    expect(diagnose('const G = createGlobalStyle`@layer base { color: red; }`')).not.toEqual([])
  })
})
