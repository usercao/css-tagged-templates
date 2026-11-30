import { hostLanguageIds } from '../constants'
import { scanCss } from '../css/scanner'
import { getTemplateLibraryProfiles, type TemplateLibraryProfile } from '../libraries/profiles'
import { analyzeTemplates } from '../template/locate'
import type { Template } from '../template/types'

export interface ProjectIndexDocument {
  languageId: string
  relativePath: string
  source: string
  uri: string
}

/** A zero-based line and UTF-16 character, as VS Code positions count them. */
export interface TextPosition {
  character: number
  line: number
}

export interface IndexedCssCustomProperty {
  end: number
  /** Computed while indexing, so locations need no document to be opened. */
  endPosition: TextPosition
  name: string
  relativePath: string
  start: number
  startPosition: TextPosition
  uri: string
}

export interface CssCustomPropertyCandidate {
  definition: IndexedCssCustomProperty
  priority: number
}

export interface CssCustomPropertyToken {
  end: number
  name: string
  start: number
}

export type CssImportResolver = (fromUri: string, specifier: string) => string | undefined

interface IndexedProjectDocument {
  cssImports: readonly string[]
  definitions: readonly IndexedCssCustomProperty[]
  references: readonly IndexedCssCustomProperty[]
}

type NameIndex = Map<string, Map<string, readonly IndexedCssCustomProperty[]>>

export class ProjectCssIndex {
  private readonly documents = new Map<string, IndexedProjectDocument>()
  /** Custom property name → document URI → occurrences, so lookups by name skip other names. */
  private readonly definitionsByName: NameIndex = new Map()
  private readonly referencesByName: NameIndex = new Map()
  private candidateCache:
    | {
        candidates: readonly CssCustomPropertyCandidate[]
        requestUri: string
        resolveCssImport: CssImportResolver
        revision: number
      }
    | undefined
  private revision = 0

  clear(): void {
    this.documents.clear()
    this.definitionsByName.clear()
    this.referencesByName.clear()
    this.revision += 1
  }

  deleteDocument(uri: string): void {
    this.removeDocument(uri)
    this.revision += 1
  }

  /**
   * One candidate per name: the definition with the best priority, then the first by location.
   * Results are cached until the index changes, since completion asks again on every keystroke.
   */
  getCustomPropertyCandidates(
    requestUri: string,
    resolveCssImport: CssImportResolver,
  ): readonly CssCustomPropertyCandidate[] {
    const cached = this.candidateCache

    if (
      cached &&
      cached.revision === this.revision &&
      cached.requestUri === requestUri &&
      cached.resolveCssImport === resolveCssImport
    ) {
      return cached.candidates
    }

    const importedCssUris = this.getImportedCssUris(requestUri, resolveCssImport)
    const candidates: CssCustomPropertyCandidate[] = []

    for (const definitionsByUri of this.definitionsByName.values()) {
      let best: CssCustomPropertyCandidate | undefined

      for (const definitions of definitionsByUri.values()) {
        for (const definition of definitions) {
          const priority = getCustomPropertyPriority(definition, requestUri, importedCssUris)

          if (
            !best ||
            priority < best.priority ||
            (priority === best.priority && compareLocations(definition, best.definition) < 0)
          ) {
            best = { definition, priority }
          }
        }
      }

      if (best) {
        candidates.push(best)
      }
    }

    candidates.sort(
      (left, right) =>
        left.priority - right.priority ||
        left.definition.name.localeCompare(right.definition.name) ||
        compareLocations(left.definition, right.definition),
    )
    this.candidateCache = { candidates, requestUri, resolveCssImport, revision: this.revision }

    return candidates
  }

  getDefinitions(
    name: string,
    requestUri: string,
    resolveCssImport: CssImportResolver,
  ): readonly IndexedCssCustomProperty[] {
    const importedCssUris = this.getImportedCssUris(requestUri, resolveCssImport)

    return getNamedOccurrences(this.definitionsByName, name)
      .map((definition) => ({
        definition,
        priority: getCustomPropertyPriority(definition, requestUri, importedCssUris),
      }))
      .sort(
        (left, right) =>
          left.priority - right.priority || compareLocations(left.definition, right.definition),
      )
      .map(({ definition }) => definition)
  }

  getReferences(name: string, includeDeclaration: boolean): readonly IndexedCssCustomProperty[] {
    const locations = new Map<string, IndexedCssCustomProperty>()
    const occurrences = [
      ...(includeDeclaration ? getNamedOccurrences(this.definitionsByName, name) : []),
      ...getNamedOccurrences(this.referencesByName, name),
    ]

    for (const occurrence of occurrences) {
      locations.set(locationKey(occurrence), occurrence)
    }

    return [...locations.values()].sort(compareLocations)
  }

  /** `templates` lets callers reuse an analysis they already have for a host document. */
  updateDocument(
    document: ProjectIndexDocument,
    templateLibraries: readonly TemplateLibraryProfile[] = getTemplateLibraryProfiles(),
    templates?: readonly Template[],
  ): void {
    const definitions: IndexedCssCustomProperty[] = []
    const references: IndexedCssCustomProperty[] = []
    const toPosition = createPositionLookup(document.source)
    const cssImports =
      isHostDocument(document) || isCssDocument(document)
        ? getCssImportSpecifiers(document.source)
        : []

    if (isCssDocument(document)) {
      const occurrences = getCssCustomPropertyOccurrences(document.source, 0)
      definitions.push(...toIndexedProperties(occurrences.definitions, document, toPosition))
      references.push(...toIndexedProperties(occurrences.references, document, toPosition))
    } else if (isHostDocument(document)) {
      const hostTemplates =
        templates ?? analyzeTemplates(document.source, document.languageId, templateLibraries)

      for (const template of hostTemplates ?? []) {
        const occurrences = getCssCustomPropertyOccurrences(
          template.maskedBody,
          template.bodyStart,
          template.dialect === 'scss',
        )
        definitions.push(...toIndexedProperties(occurrences.definitions, document, toPosition))
        references.push(...toIndexedProperties(occurrences.references, document, toPosition))
      }
    }

    this.removeDocument(document.uri)
    this.documents.set(document.uri, { cssImports, definitions, references })
    addToNameIndex(this.definitionsByName, document.uri, definitions)
    addToNameIndex(this.referencesByName, document.uri, references)
    this.revision += 1
  }

  private removeDocument(uri: string): void {
    const document = this.documents.get(uri)

    if (!document) {
      return
    }

    this.documents.delete(uri)
    removeFromNameIndex(this.definitionsByName, uri, document.definitions)
    removeFromNameIndex(this.referencesByName, uri, document.references)
  }

  private getImportedCssUris(
    requestUri: string,
    resolveCssImport: CssImportResolver,
  ): ReadonlySet<string> {
    const importedUris = new Set<string>()
    const pendingUris = [requestUri]

    while (pendingUris.length > 0) {
      const uri = pendingUris.pop()

      if (!uri) {
        continue
      }

      const document = this.documents.get(uri)

      for (const specifier of document?.cssImports ?? []) {
        const importedUri = resolveCssImport(uri, specifier)

        if (!importedUri || importedUris.has(importedUri) || importedUri === requestUri) {
          continue
        }

        importedUris.add(importedUri)
        pendingUris.push(importedUri)
      }
    }

    return importedUris
  }
}

export function findCssCustomPropertyAtOffset(
  source: string,
  offset: number,
): CssCustomPropertyToken | undefined {
  if (offset < 0 || offset > source.length) {
    return undefined
  }

  let start = Math.min(offset, source.length)

  if (start === source.length && isCustomPropertyCharacter(source[start - 1])) {
    start -= 1
  }

  while (start > 0 && isCustomPropertyCharacter(source[start - 1])) {
    start -= 1
  }

  const token = readCustomProperty(source, start)

  return token && offset <= token.end ? token : undefined
}

/**
 * The custom property prefix being typed as the first argument of `var(`, read backwards from the
 * cursor so that the cost does not depend on how much text precedes it.
 */
export function getCustomPropertyCompletionContext(
  source: string,
  offset: number,
): { hasClosingParenthesis: boolean; prefix: string } | undefined {
  let nameStart = offset

  while (nameStart > 0 && isCustomPropertyCharacter(source[nameStart - 1])) {
    nameStart -= 1
  }

  const prefix = source.slice(nameStart, offset)

  if (prefix !== '' && !prefix.startsWith('--')) {
    return undefined
  }

  let index = skipWhitespaceBackward(source, nameStart)

  if (source[index - 1] !== '(') {
    return undefined
  }

  index = skipWhitespaceBackward(source, index - 1)

  if (index < 3 || source.slice(index - 3, index).toLowerCase() !== 'var') {
    return undefined
  }

  const before = source[index - 4]

  return before === undefined || /[\s:(,]/.test(before)
    ? { hasClosingParenthesis: source[offset] === ')', prefix }
    : undefined
}

function skipWhitespaceBackward(source: string, offset: number): number {
  let index = offset

  while (index > 0 && /\s/.test(source[index - 1])) {
    index -= 1
  }

  return index
}

const hostFileLanguageIds: Readonly<Record<string, string>> = {
  cjs: 'javascript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascriptreact',
  mjs: 'javascript',
  mts: 'typescript',
  ts: 'typescript',
  tsx: 'typescriptreact',
}

/** File extensions the project index reads: CSS files and every JavaScript/TypeScript flavor. */
export const projectIndexFileExtensions: readonly string[] = [
  'css',
  ...Object.keys(hostFileLanguageIds),
]

/** The language of a project file from its extension, as VS Code would assign it. */
export function getProjectFileLanguageId(path: string): string | undefined {
  const extension = /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase()

  if (extension === 'css') {
    return 'css'
  }

  return extension === undefined ? undefined : hostFileLanguageIds[extension]
}

export function isProjectIndexablePath(relativePath: string): boolean {
  return getProjectFileLanguageId(relativePath) !== undefined
}

function getCssCustomPropertyOccurrences(
  source: string,
  sourceStart: number,
  lineComments = false,
) {
  const definitions: CssCustomPropertyToken[] = []
  const references: CssCustomPropertyToken[] = []

  scanCss(source, {
    onCode: (_character, offset) => {
      const reference = getVarReference(source, offset)

      if (reference) {
        references.push({
          end: sourceStart + reference.end,
          name: reference.name,
          start: sourceStart + reference.start,
        })
        return reference.end
      }

      const property = readCustomProperty(source, offset)

      if (!property) {
        return undefined
      }

      let next = property.end

      while (/\s/.test(source[next] ?? '')) {
        next += 1
      }

      if (source[next] === ':') {
        definitions.push({
          end: sourceStart + property.end,
          name: property.name,
          start: sourceStart + property.start,
        })
      }

      return property.end
    },
    lineComments,
  })

  return { definitions, references }
}

function addToNameIndex(
  index: NameIndex,
  uri: string,
  occurrences: readonly IndexedCssCustomProperty[],
): void {
  const byName = new Map<string, IndexedCssCustomProperty[]>()

  for (const occurrence of occurrences) {
    const entries = byName.get(occurrence.name)

    if (entries) {
      entries.push(occurrence)
    } else {
      byName.set(occurrence.name, [occurrence])
    }
  }

  for (const [name, entries] of byName) {
    let byUri = index.get(name)

    if (!byUri) {
      byUri = new Map()
      index.set(name, byUri)
    }

    byUri.set(uri, entries)
  }
}

function removeFromNameIndex(
  index: NameIndex,
  uri: string,
  occurrences: readonly IndexedCssCustomProperty[],
): void {
  for (const { name } of occurrences) {
    const byUri = index.get(name)

    if (byUri?.delete(uri) && byUri.size === 0) {
      index.delete(name)
    }
  }
}

function getNamedOccurrences(index: NameIndex, name: string): IndexedCssCustomProperty[] {
  return [...(index.get(name)?.values() ?? [])].flat()
}

function getCssImportSpecifiers(source: string): string[] {
  const specifiers = new Set<string>()
  const expressions = [
    /\bimport\s+(['"])([^'"]+\.css(?:[?#][^'"]*)?)\1/g,
    /\bfrom\s+(['"])([^'"]+\.css(?:[?#][^'"]*)?)\1/g,
    /@import\s+(?:url\(\s*)?(['"])([^'"]+\.css(?:[?#][^'"]*)?)\1\s*\)?/g,
  ]

  for (const expression of expressions) {
    for (const match of source.matchAll(expression)) {
      specifiers.add(match[2])
    }
  }

  return [...specifiers]
}

/** Current file first, then CSS reachable through imports, then the rest of the workspace. */
function getCustomPropertyPriority(
  definition: IndexedCssCustomProperty,
  requestUri: string,
  importedCssUris: ReadonlySet<string>,
): number {
  if (definition.uri === requestUri) {
    return 0
  }

  return importedCssUris.has(definition.uri) ? 1 : 2
}

function getVarReference(source: string, offset: number): CssCustomPropertyToken | undefined {
  if (
    source.slice(offset, offset + 3).toLowerCase() !== 'var' ||
    /[-_a-zA-Z0-9]/.test(source[offset - 1] ?? '')
  ) {
    return undefined
  }

  let nameStart = offset + 3

  while (/\s/.test(source[nameStart] ?? '')) {
    nameStart += 1
  }

  if (source[nameStart] !== '(') {
    return undefined
  }

  nameStart += 1

  while (/\s/.test(source[nameStart] ?? '')) {
    nameStart += 1
  }

  return readCustomProperty(source, nameStart)
}

export function isCssFile(languageId: string, path: string): boolean {
  return languageId === 'css' || path.toLowerCase().endsWith('.css')
}

function isCssDocument(document: ProjectIndexDocument): boolean {
  return isCssFile(document.languageId, document.relativePath)
}

function isCustomPropertyCharacter(character: string | undefined): boolean {
  return character !== undefined && /[-_a-zA-Z0-9]/.test(character)
}

function isHostDocument(document: ProjectIndexDocument): boolean {
  return (
    hostLanguageIds.has(document.languageId) ||
    hostLanguageIds.has(getProjectFileLanguageId(document.relativePath) ?? '')
  )
}

function locationKey(location: { end: number; start: number; uri: string }): string {
  return `${location.uri}:${location.start}:${location.end}`
}

function compareLocations(
  left: { relativePath: string; start: number },
  right: { relativePath: string; start: number },
): number {
  return left.relativePath.localeCompare(right.relativePath) || left.start - right.start
}

// Sticky, so a match is tried only at `lastIndex` without slicing the source.
const customPropertyExpression = /--[-_a-zA-Z][-_a-zA-Z0-9]*/y

function readCustomProperty(source: string, start: number): CssCustomPropertyToken | undefined {
  if (source[start] !== '-' || source[start + 1] !== '-') {
    return undefined
  }

  customPropertyExpression.lastIndex = start
  const match = customPropertyExpression.exec(source)

  return match ? { end: start + match[0].length, name: match[0], start } : undefined
}

function toIndexedProperties(
  properties: readonly CssCustomPropertyToken[],
  document: ProjectIndexDocument,
  toPosition: (offset: number) => TextPosition,
): IndexedCssCustomProperty[] {
  return properties.map((property) => ({
    ...property,
    endPosition: toPosition(property.end),
    relativePath: document.relativePath,
    startPosition: toPosition(property.start),
    uri: document.uri,
  }))
}

/** Converts offsets to positions, treating `\r\n`, `\n`, and `\r` as line breaks like VS Code. */
export function createPositionLookup(source: string): (offset: number) => TextPosition {
  let lineStarts: number[] | undefined

  return (offset) => {
    lineStarts ??= getLineStarts(source)

    let low = 0
    let high = lineStarts.length - 1

    while (low < high) {
      const middle = (low + high + 1) >>> 1

      if (lineStarts[middle] <= offset) {
        low = middle
      } else {
        high = middle - 1
      }
    }

    return { character: offset - lineStarts[low], line: low }
  }
}

function getLineStarts(source: string): number[] {
  const lineStarts = [0]

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]

    if (character === '\r' || character === '\n') {
      if (character === '\r' && source[index + 1] === '\n') {
        index += 1
      }

      lineStarts.push(index + 1)
    }
  }

  return lineStarts
}
