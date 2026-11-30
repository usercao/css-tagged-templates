import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { analyzeTemplates } from '../../src/template/locate'
import { parseSource } from '../../src/template/parse'
import type { TemplateTag } from '../../src/template/types'
import { findTemplate } from './helpers'

const manualFixtureSource = readFileSync(
  fileURLToPath(new URL('../fixtures/workspace/example.tsx', import.meta.url)),
  'utf8',
)

interface TemplatePatternExample {
  expectedTags: readonly TemplateTag[]
  id: string
  needle: string
  source: string
  tag: TemplateTag
}

const staticMixinSource = [
  "import styled, { css } from 'styled-components'",
  'const mixin = css`',
  '  color: green;',
  '  font-size: 1rem;',
  '`;',
  '',
  'const MyComp = styled.div`',
  '  background-color: yellow;',
  '  ${mixin};',
  '`;',
].join('\n')

const dynamicMixinSource = [
  "import styled, { css } from 'styled-components'",
  'const mixin = css<{ $primary: boolean }>`',
  '  color: green;',
  '  ${(props) =>',
  '    props.$primary',
  '      ? css`',
  '          background: white;',
  '        `',
  '      : css`',
  '          background: black;',
  '        `',
  '  }',
  '`;',
  '',
  'const MyComp = styled.div<{ $primary: boolean }>`',
  '  background-color: yellow;',
  '  ${mixin};',
  '`;',
].join('\n')

const templatePatternExamples: readonly TemplatePatternExample[] = [
  {
    expectedTags: ['styled'],
    id: 'static-component-styles',
    needle: 'background: #bf4f74;',
    source: [
      "import styled from 'styled-components'",
      'const Button = styled.button`',
      '  background: #bf4f74;',
      '  color: white;',
      '  padding: 1em 2em;',
      '  border-radius: 4px;',
      '  transition: all 0.2s ease-in-out;',
      '',
      '  &:hover {',
      '    transform: translateY(-1px);',
      '    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['css', 'styled'],
    id: 'static-mixins',
    needle: 'background-color: yellow;',
    source: staticMixinSource,
    tag: 'styled',
  },
  {
    expectedTags: ['keyframes', 'styled'],
    id: 'keyframes',
    needle: 'transform: rotate(0deg);',
    source: [
      "import styled, { keyframes } from 'styled-components'",
      'const rotate = keyframes`',
      '  from {',
      '    transform: rotate(0deg);',
      '  }',
      '  to {',
      '    transform: rotate(360deg);',
      '  }',
      '`;',
      '',
      'const Rotate = styled.div`',
      '  display: inline-block;',
      '  animation: ${rotate} 2s linear infinite;',
      '  padding: 2rem 1rem;',
      '  font-size: 2rem;',
      '`;',
    ].join('\n'),
    tag: 'keyframes',
  },
  {
    expectedTags: ['styled'],
    id: 'component-references',
    needle: 'margin: 0.5em;',
    source: [
      "import styled from 'styled-components'",
      "import { Button } from './button'",
      'const Container = styled.div`',
      '  ${Button} {',
      '    color: red;',
      '    margin: 0.5em;',
      '',
      '    &:hover {',
      '      color: darkred;',
      '    }',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'intrinsic-attrs',
    needle: 'border: 2px solid palevioletred;',
    source: [
      "import styled from 'styled-components'",
      'const Input = styled.input.attrs((props) => ({',
      '  type: "text",',
      '  size: props.size || "1em",',
      '}))`',
      '  color: palevioletred;',
      '  font-size: 1em;',
      '  border: 2px solid palevioletred;',
      '  border-radius: 3px;',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'wrapped-component-attrs',
    needle: 'color: red;',
    source: [
      "import styled from 'styled-components'",
      "import { Button, type ButtonProps } from './button'",
      'const LocalButton = styled(Button).attrs<Partial<ButtonProps>>(() => ({',
      '  tabIndex: 0,',
      '}))`',
      '  color: red;',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'typed-polymorphic-component',
    needle: 'font-weight: bold;',
    source: [
      "import type * as React from 'react'",
      "import styled from 'styled-components'",
      'type ElementType = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";',
      '',
      'const HtmlTag = <T extends ElementType>({',
      '  tag: Tag,',
      '  ...props',
      '}: {',
      '  tag: T;',
      '  children?: React.ReactNode;',
      '} & React.JSX.IntrinsicElements[T]) => <Tag {...(props as any)} />;',
      '',
      'const Title = styled(HtmlTag)`',
      '  font-weight: bold;',
      '`;',
      '',
      '<Title tag="h1">Heading 1</Title>;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'dynamic-property-values',
    needle: 'background: #bf4f74;',
    source: [
      "import styled from 'styled-components'",
      'const Button = styled.button<{ $primary: boolean }>`',
      '  background: #bf4f74;',
      '  color: ${(props) => (props.$primary ? "white" : "#BF4F74")};',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['css', 'css', 'styled'],
    id: 'dynamic-css-properties',
    needle: 'background: #BF4F74;',
    source: [
      "import styled, { css } from 'styled-components'",
      'const Button = styled.button<{ $primary: boolean }>`',
      '  background: #BF4F74;',
      '  ${props => props.$primary',
      '    ? css`',
      '        color: white;',
      '        font-size: 1rem;',
      '        padding: 1em 2em;',
      '      `',
      '    : css`',
      '        color: #BF4F74;',
      '        font-size: 2rem;',
      '        padding: 2em 4em;',
      '      `',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['css', 'css', 'css', 'styled'],
    id: 'dynamic-mixins',
    needle: 'background-color: yellow;',
    source: dynamicMixinSource,
    tag: 'styled',
  },
  {
    expectedTags: ['globalStyle'],
    id: 'global-styles',
    needle: 'margin: 0;',
    source: [
      "import { createGlobalStyle } from 'styled-components'",
      'const GlobalStyle = createGlobalStyle`',
      '  body {',
      '    margin: 0;',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'globalStyle',
  },
  {
    expectedTags: ['styled'],
    id: 'nested-class-selectors',
    needle: 'color: blue;',
    source: [
      "import styled from 'styled-components'",
      'const Button = styled.button`',
      '  color: blue;',
      '',
      '  .myGlobalClass {',
      '    color: red;',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'prop-derived-values',
    needle: '  color:',
    source: [
      "import styled from 'styled-components'",
      'const Button = styled.button<{ $color: string }>`',
      '  color: ${(props) => props.$color};',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['css'],
    id: 'static-css-prop',
    needle: 'background: papayawhip;',
    source: [
      "import { css } from 'styled-components'",
      'const MyComponent = () => {',
      '  return (',
      '    <div',
      '      css={css`',
      '        background: papayawhip;',
      '        color: red;',
      '      `}',
      '    />',
      '  );',
      '};',
    ].join('\n'),
    tag: 'css',
  },
  {
    expectedTags: ['css'],
    id: 'dynamic-css-prop-value',
    needle: 'background: papayawhip;',
    source: [
      "import { css } from 'styled-components'",
      'const MyComponent = ({ color }: { color: string }) => {',
      '  return (',
      '    <div',
      '      css={css`',
      '        background: papayawhip;',
      '        color: ${() => color};',
      '      `}',
      '    />',
      '  );',
      '};',
    ].join('\n'),
    tag: 'css',
  },
  {
    expectedTags: ['styled'],
    id: 'calculated-values',
    needle: 'border-radius: 50%;',
    source: [
      "import styled from 'styled-components'",
      "import { CIRCUMFERENCE } from './constants'",
      'const Circle = styled.div`',
      '  width: ${CIRCUMFERENCE}px;',
      '  height: ${CIRCUMFERENCE}px;',
      '  border-radius: 50%;',
      '  border: 1px solid black;',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
  {
    expectedTags: ['styled'],
    id: 'doubled-ampersand-specificity',
    needle: 'color: red;',
    source: [
      "import styled from 'styled-components'",
      'const Button = styled(BaseButton)`',
      '  && {',
      '    color: red;',
      '  }',
      '`;',
    ].join('\n'),
    tag: 'styled',
  },
]

const plainTemplateMixinSource = [
  "import { css } from 'styled-components'",
  'export const mixin = css<{ $primary: boolean }>`',
  '  color: green;',
  '  ${(props) =>',
  '    props.$primary',
  '      ? `background: white;`',
  '      : `background: black;`',
  '  }',
  '`;',
].join('\n')

function findExampleTemplate(source: string, needle: string) {
  const cursorOffset = source.indexOf(needle)

  if (cursorOffset === -1) {
    throw new Error(`Missing example text: ${needle}`)
  }

  const template = findTemplate(source, cursorOffset, 'typescriptreact')

  if (!template) {
    throw new Error(`Expected a template at example text: ${needle}`)
  }

  return template
}

function recognizedTags(source: string) {
  return (analyzeTemplates(source, 'typescriptreact') ?? []).map((template) => template.tag).sort()
}

// Validate examples with the same parser the extension ships, including recoverable errors.
function getSyntaxErrors(source: string) {
  const parsed = parseSource(source, 'typescriptreact')

  if (!parsed || parsed.source !== source) {
    return ['Unable to parse the example']
  }

  return parsed.file.errors
}

describe('styled-components template patterns', () => {
  it('keeps every template pattern in the manual fixture', () => {
    const templates = analyzeTemplates(manualFixtureSource, 'typescriptreact') ?? []
    const tagCounts = templates.reduce<Record<TemplateTag, number>>(
      (counts, template) => ({
        ...counts,
        [template.tag]: counts[template.tag] + 1,
      }),
      { css: 0, globalStyle: 0, keyframes: 0, styled: 0 },
    )

    expect(tagCounts).toEqual({ css: 9, globalStyle: 2, keyframes: 2, styled: 17 })
    expect(templates.every((template) => template.library === 'styled-components')).toBe(true)

    for (const fixtureSymbol of [
      'StaticButton',
      'StaticMixinComponent',
      'KeyframeComponent',
      'ComponentReferenceContainer',
      'AttrsInput',
      'WrappedAttrsButton',
      'TypeSafeTitle',
      'DynamicValueButton',
      'DynamicCssButton',
      'DynamicMixinComponent',
      'GlobalReset',
      'NestedClassButton',
      'GeneratedColorButton',
      'StaticCssPropExample',
      'DynamicCssPropExample',
      'CalculatedValueCircle',
      'SpecificityButton',
    ]) {
      expect(manualFixtureSource).toContain(fixtureSymbol)
    }
  })

  it('recognizes default, named, and namespace imports', () => {
    const defaultImportSource = [
      "import styled, { css, keyframes } from 'styled-components'",
      'const Button = styled.button`color: red;`',
      'const rules = css`display: grid;`',
      'const animation = keyframes`from { opacity: 0; }`',
    ].join('\n')
    const namedImportSource = [
      "import { css, keyframes, styled } from 'styled-components'",
      'const Button = styled.button`color: red;`',
      'const rules = css`display: grid;`',
      'const animation = keyframes`from { opacity: 0; }`',
    ].join('\n')
    const namespaceImportSource = [
      "import * as sc from 'styled-components'",
      'const Button = sc.styled.button`color: red;`',
      'const rules = sc.css`display: grid;`',
      'const animation = sc.keyframes`from { opacity: 0; }`',
    ].join('\n')

    for (const source of [defaultImportSource, namedImportSource, namespaceImportSource]) {
      expect(findExampleTemplate(source, 'color: red;')).toMatchObject({
        library: 'styled-components',
        tag: 'styled',
      })
      expect(recognizedTags(source)).toEqual(['css', 'keyframes', 'styled'])
    }
  })

  it.each(templatePatternExamples)('recognizes $id', (example) => {
    const template = findExampleTemplate(example.source, example.needle)

    expect(getSyntaxErrors(example.source)).toEqual([])
    expect(template).toMatchObject({ library: 'styled-components', tag: example.tag })
    expect(template.maskedBody).toContain(example.needle)
    expect(recognizedTags(example.source)).toEqual([...example.expectedTags].sort())
  })

  it('masks runtime expressions while retaining surrounding static CSS', () => {
    const dynamicExamples = templatePatternExamples.filter((example) =>
      [
        'dynamic-property-values',
        'dynamic-css-properties',
        'dynamic-mixins',
        'prop-derived-values',
        'dynamic-css-prop-value',
        'calculated-values',
      ].includes(example.id),
    )

    for (const example of dynamicExamples) {
      const template = findExampleTemplate(example.source, example.needle)

      expect(template.interpolations.length).toBeGreaterThan(0)
      expect(template.maskedBody).not.toContain('${')
    }
  })

  it('ignores plain template strings returned from interpolations', () => {
    expect(findExampleTemplate(plainTemplateMixinSource, 'color: green;')).toMatchObject({
      library: 'styled-components',
      tag: 'css',
    })
    expect(recognizedTags(plainTemplateMixinSource)).toEqual(['css'])
  })
})

describe('unsupported styled-components forms', () => {
  it('does not create a CSS editing region for object syntax', () => {
    const source = [
      "import styled from 'styled-components'",
      "const ObjectSyntax = styled.div({ color: 'red' })",
    ].join('\n')

    expect(recognizedTags(source)).toEqual([])
  })

  it('recognizes a withConfig chain as a styled template', () => {
    const source = [
      "import styled from 'styled-components'",
      "const Button = styled.button.withConfig({ displayName: 'Button' })`",
      '  color: red;',
      '`;',
    ].join('\n')

    expect(findExampleTemplate(source, 'color: red;')).toMatchObject({
      library: 'styled-components',
      tag: 'styled',
    })
  })

  it('recognizes css tags in a dynamically selected css prop', () => {
    const source = [
      "import { css } from 'styled-components'",
      'const View = ({ active }: { active: boolean }) => (',
      '  <div',
      '    css={active ? css`color: white;` : css`color: black;`}',
      '  />',
      ');',
    ].join('\n')

    expect(recognizedTags(source)).toEqual(['css', 'css'])
  })
})
