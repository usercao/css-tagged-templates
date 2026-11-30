import { describe, expect, it } from 'vitest'
import { TextDocument } from 'vscode-languageserver-textdocument'

import { isCssOffsetProtected } from '../../src/css/scanner'
import {
  findCssCustomPropertyAtOffset,
  getCustomPropertyCompletionContext,
  isProjectIndexablePath,
  ProjectCssIndex,
} from '../../src/projectIndex/projectCssIndex'
import { TemplateCache } from '../../src/template/cache'

const workspaceUri = 'file:///workspace'

function uri(path: string): string {
  return `${workspaceUri}/${path}`
}

function resolveCssImport(fromUri: string, specifier: string): string | undefined {
  const paths = new Map([
    [
      uri('app.tsx'),
      new Map([['./components/Button.module.css', uri('components/Button.module.css')]]),
    ],
  ])

  return paths.get(fromUri)?.get(specifier)
}

describe('ProjectCssIndex', () => {
  it('ranks the current file first, then imported CSS, then the rest of the workspace', () => {
    const index = new ProjectCssIndex()
    const consumerUri = uri('app.tsx')

    index.updateDocument({
      languageId: 'css',
      relativePath: 'tokens/colors.css',
      source: ':root { --brand: #176b5b; /* --comment: red; */ content: "--literal: blue"; }',
      uri: uri('tokens/colors.css'),
    })
    index.updateDocument({
      languageId: 'css',
      relativePath: 'components/Button.module.css',
      source: ':root { --button-accent: #123456; }',
      uri: uri('components/Button.module.css'),
    })
    index.updateDocument({
      languageId: 'css',
      relativePath: 'components/Card.module.css',
      source: ':root { --card-accent: #654321; }',
      uri: uri('components/Card.module.css'),
    })
    index.updateDocument({
      languageId: 'typescriptreact',
      relativePath: 'app.tsx',
      source: [
        "import { css } from 'styled-components'",
        "import styles from './components/Button.module.css'",
        'const local = css`',
        '  --local-accent: var(--brand);',
        '`',
      ].join('\n'),
      uri: consumerUri,
    })

    expect(
      index
        .getCustomPropertyCandidates(consumerUri, resolveCssImport)
        .map(({ definition, priority }) => [definition.name, priority]),
    ).toEqual([
      ['--local-accent', 0],
      ['--button-accent', 1],
      // Custom properties are global even in CSS Modules, so unimported files still contribute.
      ['--brand', 2],
      ['--card-accent', 2],
    ])
    expect(index.getDefinitions('--card-accent', consumerUri, resolveCssImport)).toHaveLength(1)
    expect(index.getReferences('--brand', true)).toHaveLength(2)
  })

  it('resolves transitive CSS imports while avoiding import cycles', () => {
    const index = new ProjectCssIndex()
    const consumerUri = uri('app.tsx')
    const importMap = new Map([
      [consumerUri, new Map([['./styles/global.css', uri('styles/global.css')]])],
      [uri('styles/global.css'), new Map([['../tokens/colors.css', uri('tokens/colors.css')]])],
      [uri('tokens/colors.css'), new Map([['../styles/global.css', uri('styles/global.css')]])],
    ])

    index.updateDocument({
      languageId: 'css',
      relativePath: 'styles/global.css',
      source: '@import "../tokens/colors.css"; :root { --global: black; }',
      uri: uri('styles/global.css'),
    })
    index.updateDocument({
      languageId: 'css',
      relativePath: 'tokens/colors.css',
      source: '@import "../styles/global.css"; :root { --linked-token: white; }',
      uri: uri('tokens/colors.css'),
    })
    index.updateDocument({
      languageId: 'typescriptreact',
      relativePath: 'app.tsx',
      source: "import './styles/global.css'",
      uri: consumerUri,
    })

    const resolver = (fromUri: string, specifier: string) => importMap.get(fromUri)?.get(specifier)

    expect(
      index
        .getCustomPropertyCandidates(consumerUri, resolver)
        .map(({ definition, priority }) => [definition.name, priority]),
    ).toEqual([
      ['--global', 1],
      ['--linked-token', 1],
    ])
  })

  it('indexes templates in every JavaScript and TypeScript module flavor', () => {
    for (const path of ['a.css', 'b.mjs', 'c.cjs', 'd.mts', 'e.cts', 'f.TSX']) {
      expect(isProjectIndexablePath(path)).toBe(true)
    }
    expect(isProjectIndexablePath('g.scss')).toBe(false)

    const index = new ProjectCssIndex()

    index.updateDocument({
      languageId: 'typescript',
      relativePath: 'theme.mts',
      source: [
        "import { css } from 'styled-components'",
        'const accent = <T,>(value: T) => value',
        'export const theme = css`--accent: red;`',
      ].join('\n'),
      uri: uri('theme.mts'),
    })

    expect(index.getReferences('--accent', true).map((entry) => entry.relativePath)).toEqual([
      'theme.mts',
    ])
  })

  it('keeps custom properties of templates supplied by the template cache while code does not parse', () => {
    const index = new ProjectCssIndex()
    const parsedSource = [
      "import { css } from 'styled-components'",
      'export const theme = css`--accent: red;`',
    ].join('\n')
    const cache = new TemplateCache()
    const document = { languageId: 'typescript', uri: uri('theme.ts') }

    cache.findTemplates({ ...document, source: parsedSource, version: 1 })

    const editedSource = `${parsedSource}\nconst broken = (`
    const templates = cache.findTemplates({ ...document, source: editedSource, version: 2 })

    index.updateDocument(
      { ...document, relativePath: 'theme.ts', source: editedSource },
      undefined,
      templates,
    )

    expect(index.getReferences('--accent', true).map((entry) => entry.relativePath)).toEqual([
      'theme.ts',
    ])
  })

  it('refreshes cached candidates and name lookups when documents change', () => {
    const index = new ProjectCssIndex()
    const consumerUri = uri('app.tsx')
    const update = (path: string, source: string) =>
      index.updateDocument({ languageId: 'css', relativePath: path, source, uri: uri(path) })
    const candidates = () =>
      index
        .getCustomPropertyCandidates(consumerUri, resolveCssImport)
        .map(({ definition }) => `${definition.name}@${definition.relativePath}`)

    update('b.css', ':root { --shared: 1px; --only-b: 2px; }')
    update('a.css', ':root { --shared: 3px; } .x { width: var(--only-b); }')

    // Equal priorities resolve to the first location, independent of indexing order.
    expect(candidates()).toEqual(['--only-b@b.css', '--shared@a.css'])

    update('a.css', ':root { --renamed: 3px; }')

    expect(candidates()).toEqual(['--only-b@b.css', '--renamed@a.css', '--shared@b.css'])
    expect(index.getReferences('--only-b', false)).toEqual([])

    index.deleteDocument(uri('b.css'))

    expect(candidates()).toEqual(['--renamed@a.css'])
    expect(index.getDefinitions('--shared', consumerUri, resolveCssImport)).toEqual([])
  })

  it('records VS Code positions for indexed occurrences across line break styles', () => {
    const index = new ProjectCssIndex()
    const source = ':root {\r\n  --a: 1px;\r  --b: 2px;\n}\r\n.x { width: var(--a); }'
    const textDocument = TextDocument.create(uri('mixed.css'), 'css', 1, source)

    index.updateDocument({
      languageId: 'css',
      relativePath: 'mixed.css',
      source,
      uri: uri('mixed.css'),
    })

    const occurrences = [...index.getReferences('--a', true), ...index.getReferences('--b', true)]

    expect(occurrences).toHaveLength(3)

    for (const occurrence of occurrences) {
      expect(occurrence.startPosition).toEqual(textDocument.positionAt(occurrence.start))
      expect(occurrence.endPosition).toEqual(textDocument.positionAt(occurrence.end))
    }
  })

  it('detects a custom property prefix typed as the first var() argument', () => {
    const contextAt = (text: string) => {
      const offset = text.indexOf('|')

      return getCustomPropertyCompletionContext(text.replace('|', ''), offset)
    }

    expect(contextAt('color: var(--br|)')).toEqual({ hasClosingParenthesis: true, prefix: '--br' })
    expect(contextAt('color: VAR( |')).toEqual({ hasClosingParenthesis: false, prefix: '' })
    expect(contextAt('var(|')).toEqual({ hasClosingParenthesis: false, prefix: '' })
    expect(contextAt('a: calc(1px,var(--x|')).toEqual({
      hasClosingParenthesis: false,
      prefix: '--x',
    })
    expect(contextAt('color: var(-|')).toBeUndefined()
    expect(contextAt('color: var(brand|')).toBeUndefined()
    expect(contextAt('color: myvar(--x|')).toBeUndefined()
    expect(contextAt('color: var(--a, --b|')).toBeUndefined()
  })

  it('locates custom property tokens and rejects protected CSS text', () => {
    const source = 'color: var(--brand); /* --comment */ content: "--literal";'
    const tokenOffset = source.indexOf('--brand') + 4

    expect(findCssCustomPropertyAtOffset(source, tokenOffset)).toEqual({
      end: source.indexOf('--brand') + '--brand'.length,
      name: '--brand',
      start: source.indexOf('--brand'),
    })
    expect(isCssOffsetProtected(source, source.indexOf('--comment'))).toBe(true)
    expect(isCssOffsetProtected(source, source.indexOf('--literal'))).toBe(true)
  })
})
