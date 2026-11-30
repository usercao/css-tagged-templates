import * as vscode from 'vscode'
import {
  CompletionItemTag,
  getDefaultCSSDataProvider,
  InsertTextFormat,
  type CompletionItem as CssCompletionItem,
  type LanguageService as CssLanguageService,
  type IAtDirectiveData,
  type IPropertyData,
  type Range as CssRange,
} from 'vscode-css-languageservice'
import { TextDocument } from 'vscode-languageserver-textdocument'

import { getTemplateLibraries } from '../config'
import { virtualDocumentScheme } from '../constants'
import {
  getAtRuleCompletionContext,
  getSelectorCompletionContext,
  isInCssComment,
  type AtRuleCompletionContext,
  type SelectorCompletionContext,
} from '../css/completionContext'
import {
  cssLanguageService,
  getLanguageService,
  getStylesheet,
  isSassOnlyCompletion,
} from '../css/service'
import {
  getVirtualCssDocument,
  mapVirtualRangeToSourceOffsets,
  type VirtualCssDocument,
} from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import { getTemplateDocument } from './documents'

const cssPropertyNames = new Set(
  getDefaultCSSDataProvider()
    .provideProperties()
    .map((property) => property.name),
)

const cssAtDirectives = getDefaultCSSDataProvider().provideAtDirectives()

const cssProperties = getDefaultCSSDataProvider().provideProperties()

const globalStyleAtRuleNames = new Set([
  '@container',
  '@counter-style',
  '@font-face',
  '@font-feature-values',
  '@font-palette-values',
  '@keyframes',
  '@layer',
  '@media',
  '@page',
  '@position-try',
  '@property',
  '@scope',
  '@starting-style',
  '@supports',
  '@view-transition',
])

const nestedAtRuleNames = new Set([
  '@container',
  '@keyframes',
  '@layer',
  '@media',
  '@scope',
  '@starting-style',
  '@supports',
])

const descriptorFallbackPropertyNames = new Map<string, ReadonlySet<string>>([
  ['@font-face', new Set(['font-family'])],
])

type CssCompletionService = Pick<CssLanguageService, 'doComplete' | 'parseStylesheet'>
type Documentation = CssCompletionItem['documentation']

// CSS data documentation is most of a completion response, so it is only sent for the item the
// user focuses, through `resolveCompletionItem`.
const pendingDocumentation = new WeakMap<vscode.CompletionItem, NonNullable<Documentation>>()

function setLazyDocumentation(completion: vscode.CompletionItem, documentation: Documentation) {
  if (documentation) {
    pendingDocumentation.set(completion, documentation)
  }
}

/** A CSS document whose text after `prefixLength` maps 1:1 onto the host text at `sourceStart`. */
interface CompletionDocument {
  document: TextDocument
  prefixLength: number
  sourceLength: number
  sourceStart: number
}

function toCompletionDocument({
  document,
  prefixLength,
  template,
}: VirtualCssDocument): CompletionDocument {
  return {
    document,
    prefixLength,
    sourceLength: template.maskedBody.length,
    sourceStart: template.bodyStart,
  }
}

export class CssCompletionProvider implements vscode.CompletionItemProvider {
  constructor(
    private readonly templateCache = new TemplateCache(),
    private readonly cssCompletionService?: CssCompletionService,
  ) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): vscode.CompletionList | undefined {
    if (token.isCancellationRequested) {
      return undefined
    }

    const source = document.getText()
    const cursorOffset = document.offsetAt(position)
    const template = this.templateCache.findTemplate(
      getTemplateDocument(document, source),
      cursorOffset,
      getTemplateLibraries(document.uri),
    )

    if (!template || isInCssComment(template, cursorOffset - template.bodyStart)) {
      return undefined
    }

    const virtualCss = getVirtualCssDocument(template)
    const virtualOffset = virtualCss.prefixLength + cursorOffset - template.bodyStart
    const atRuleContext = getAtRuleCompletionContext(source, cursorOffset, template)
    const completionService = this.cssCompletionService ?? getLanguageService(template.dialect)
    const cssItems = getCssCompletionItems(
      completionService,
      virtualCss.document,
      virtualCss.document.positionAt(virtualOffset),
    ).filter((item) => template.dialect !== 'scss' || !isSassOnlyCompletion(item))

    if (token.isCancellationRequested) {
      return undefined
    }

    const selectorContext = getSelectorCompletionContext(source, cursorOffset, template)
    const usesSelectorFallback = selectorContext && isSelectorCompletionContext(selectorContext)
    const items = cssItems
      .filter((item) =>
        shouldIncludeCssCompletion(item, atRuleContext, Boolean(usesSelectorFallback)),
      )
      .flatMap((item) => {
        const completion = toSafeCompletionItem(item, document, toCompletionDocument(virtualCss))
        return completion ? [completion] : []
      })
    const existingLabels = new Set(items.map(completionLabel))
    const atRuleItems = getAtRuleCompletionItems(document, atRuleContext, existingLabels)
    atRuleItems.forEach((item) => existingLabels.add(completionLabel(item)))
    const selectorItems = usesSelectorFallback
      ? getSelectorCompletionItems(
          this.cssCompletionService ?? cssLanguageService,
          selectorContext,
          document,
          existingLabels,
        )
      : []

    if (token.isCancellationRequested) {
      return undefined
    }

    // VS Code filters a complete list locally while the word grows instead of requesting and
    // transferring every candidate again. The list stays incomplete only while the text can still
    // become an exact type selector, which is preselected with the typed casing.
    const isIncomplete =
      selectorContext !== undefined && canBecomeTypeSelector(selectorContext.text)

    return new vscode.CompletionList([...items, ...atRuleItems, ...selectorItems], isIncomplete)
  }

  resolveCompletionItem(item: vscode.CompletionItem): vscode.CompletionItem {
    const documentation = pendingDocumentation.get(item)

    if (documentation !== undefined) {
      item.documentation = toDocumentation(documentation)
      pendingDocumentation.delete(item)
    }

    return item
  }
}

function getSelectorCompletionItems(
  cssCompletionService: CssCompletionService,
  selectorContext: SelectorCompletionContext,
  document: vscode.TextDocument,
  existingLabels: ReadonlySet<string>,
) {
  const selectorDocument = createSelectorDocument(document, selectorContext)
  const cssItems = getCssCompletionItems(
    cssCompletionService,
    selectorDocument.document,
    selectorDocument.document.positionAt(selectorContext.text.length),
  )
  const completesPseudoSelector = selectorContext.text.includes(':')

  return cssItems
    .filter(
      (item) =>
        (completesPseudoSelector ? item.label.startsWith(':') : isTypeSelectorCompletion(item)) &&
        !existingLabels.has(item.label),
    )
    .flatMap((item) => {
      const completion = toSafeSelectorCompletionItem(
        item,
        document,
        selectorDocument,
        selectorContext,
      )

      if (completion && !completesPseudoSelector) {
        const completesExactTypeSelector =
          item.label.toLowerCase() === selectorContext.text.toLowerCase()

        if (completesExactTypeSelector) {
          completion.filterText = selectorContext.text
          completion.preselect = true
        }
      }

      return completion ? [completion] : []
    })
}

function isTypeSelectorCompletion(item: CssCompletionItem) {
  return !item.label.startsWith(':') && /^[a-zA-Z][\w-]*$/.test(item.label)
}

let typeSelectorNames: readonly string[] | undefined

/** Whether typing more letters can turn `text` into a type selector such as `div`. */
function canBecomeTypeSelector(text: string) {
  if (!/^[a-zA-Z][\w-]*$/.test(text)) {
    return false
  }

  if (!typeSelectorNames) {
    const document = TextDocument.create(`${virtualDocumentScheme}:/type-selectors`, 'css', 1, '')

    typeSelectorNames = getCssCompletionItems(cssLanguageService, document, document.positionAt(0))
      .filter(isTypeSelectorCompletion)
      .map((item) => item.label.toLowerCase())
  }

  const prefix = text.toLowerCase()
  return typeSelectorNames.some((name) => name.startsWith(prefix))
}

function getCssCompletionItems(
  cssCompletionService: CssCompletionService,
  document: TextDocument,
  position: Parameters<CssCompletionService['doComplete']>[1],
): CssCompletionItem[] {
  try {
    const stylesheet = getStylesheet(cssCompletionService, document)
    const completions = cssCompletionService.doComplete(document, position, stylesheet)

    return Array.isArray(completions?.items) ? completions.items.filter(isCssCompletionItem) : []
  } catch {
    return []
  }
}

function isCssCompletionItem(value: unknown): value is CssCompletionItem {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    typeof (value as { label?: unknown }).label === 'string'
  )
}

function shouldIncludeCssCompletion(
  item: CssCompletionItem,
  atRuleContext: AtRuleCompletionContext | undefined,
  usesSelectorFallback: boolean,
) {
  if (
    atRuleContext?.kind === 'blocked' ||
    atRuleContext?.kind === 'descriptor' ||
    atRuleContext?.kind === 'name'
  ) {
    return false
  }

  if (item.label.startsWith('@')) {
    return false
  }

  if (atRuleContext?.kind === 'prelude') {
    return false
  }

  if (atRuleContext?.kind === 'rule' || atRuleContext?.kind === 'descriptor-value') {
    return !item.label.startsWith(':')
  }

  return !usesSelectorFallback || !item.label.startsWith(':')
}

function getAtRuleCompletionItems(
  document: vscode.TextDocument,
  context: AtRuleCompletionContext | undefined,
  existingLabels: ReadonlySet<string>,
): vscode.CompletionItem[] {
  if (
    !context ||
    context.kind === 'blocked' ||
    context.kind === 'descriptor-value' ||
    context.kind === 'prelude' ||
    context.kind === 'rule'
  ) {
    return []
  }

  if (context.kind === 'descriptor') {
    const fallbackPropertyNames = descriptorFallbackPropertyNames.get(context.atRuleName)

    return cssProperties
      .filter(
        (property) =>
          property.atRule === context.atRuleName || fallbackPropertyNames?.has(property.name),
      )
      .filter((property) => !existingLabels.has(property.name))
      .map((property) =>
        toDataPropertyCompletionItem(property, document, context.sourceStart, context.text.length),
      )
  }

  return cssAtDirectives
    .filter(
      (atRule) =>
        nestedAtRuleNames.has(atRule.name) ||
        (context.allowsTopLevelRules && globalStyleAtRuleNames.has(atRule.name)),
    )
    .filter((atRule) => !existingLabels.has(atRule.name))
    .map((atRule) =>
      toAtRuleCompletionItem(atRule, document, context.sourceStart, context.text.length),
    )
}

function toAtRuleCompletionItem(
  atRule: IAtDirectiveData,
  document: vscode.TextDocument,
  sourceStart: number,
  sourceLength: number,
) {
  const completion = new vscode.CompletionItem(atRule.name, vscode.CompletionItemKind.Keyword)

  completion.detail = 'CSS at-rule'
  setLazyDocumentation(completion, atRule.description)
  completion.filterText = atRule.name
  completion.range = new vscode.Range(
    document.positionAt(sourceStart),
    document.positionAt(sourceStart + sourceLength),
  )
  completion.insertText = atRule.name
  completion.sortText = `!${atRule.name}`

  return completion
}

function toDataPropertyCompletionItem(
  property: IPropertyData,
  document: vscode.TextDocument,
  sourceStart: number,
  sourceLength: number,
) {
  const completion = new vscode.CompletionItem(property.name, vscode.CompletionItemKind.Property)

  completion.detail = property.syntax
  setLazyDocumentation(completion, property.description)
  completion.filterText = property.name
  completion.range = new vscode.Range(
    document.positionAt(sourceStart),
    document.positionAt(sourceStart + sourceLength),
  )
  completion.insertText = new vscode.SnippetString(`${property.name}: $0;`)
  completion.sortText = `!${property.name}`

  return completion
}

function completionLabel(item: vscode.CompletionItem) {
  return typeof item.label === 'string' ? item.label : item.label.label
}

function isSelectorCompletionContext(context: SelectorCompletionContext) {
  const selector = context.text.trim()

  if (selector.startsWith('@')) {
    return false
  }

  if (/^[a-zA-Z][\w-]*$/.test(selector)) {
    return !cssPropertyNames.has(selector.toLowerCase())
  }

  if (!/:{1,2}[-\w]*$/.test(selector)) {
    return false
  }

  const selectorPrefix = selector.slice(0, selector.indexOf(':')).trim().toLowerCase()
  return !selectorPrefix.startsWith('--') && !cssPropertyNames.has(selectorPrefix)
}

function createSelectorDocument(
  document: vscode.TextDocument,
  context: SelectorCompletionContext,
): CompletionDocument {
  return {
    document: TextDocument.create(
      `${virtualDocumentScheme}:${document.uri.toString()}?selector-start=${context.sourceStart}`,
      'css',
      document.version,
      context.text,
    ),
    prefixLength: 0,
    sourceLength: context.text.length,
    sourceStart: context.sourceStart,
  }
}

function toSelectorCompletionItem(
  item: CssCompletionItem,
  document: vscode.TextDocument,
  selectorDocument: CompletionDocument,
  selectorContext: SelectorCompletionContext,
): vscode.CompletionItem | undefined {
  const completion = toCompletionItem(item, document, selectorDocument)
  const textEdit = getTextEdit(item)

  if (!completion || !textEdit) {
    return completion
  }

  const pseudoSelectorStart = selectorDocument.document.offsetAt(textEdit.range.start)
  const selectorRange = new vscode.Range(
    document.positionAt(selectorContext.sourceStart),
    document.positionAt(selectorContext.sourceStart + selectorContext.text.length),
  )
  const selectorText = `${selectorContext.text.slice(0, pseudoSelectorStart)}${textEdit.newText}`

  completion.range = selectorRange
  completion.insertText = toInsertText(selectorText, item.insertTextFormat)
  completion.filterText = selectorText

  return completion
}

function toSafeSelectorCompletionItem(
  item: CssCompletionItem,
  document: vscode.TextDocument,
  selectorDocument: CompletionDocument,
  selectorContext: SelectorCompletionContext,
): vscode.CompletionItem | undefined {
  try {
    return toSelectorCompletionItem(item, document, selectorDocument, selectorContext)
  } catch {
    return undefined
  }
}

function toSafeCompletionItem(
  item: CssCompletionItem,
  document: vscode.TextDocument,
  virtualCss: CompletionDocument,
): vscode.CompletionItem | undefined {
  try {
    return toCompletionItem(item, document, virtualCss)
  } catch {
    return undefined
  }
}

function toVscodeCompletionItemKind(kind: CssCompletionItem['kind']) {
  if (typeof kind !== 'number' || kind < 1 || kind > 25) {
    return vscode.CompletionItemKind.Property
  }

  // LSP completion kinds are one-based while the matching VS Code enum is zero-based.
  return (kind - 1) as vscode.CompletionItemKind
}

function toCompletionItem(
  item: CssCompletionItem,
  document: vscode.TextDocument,
  virtualCss: CompletionDocument,
): vscode.CompletionItem | undefined {
  const completion = new vscode.CompletionItem(item.label, toVscodeCompletionItemKind(item.kind))
  const textEdit = getTextEdit(item)

  if (textEdit) {
    const range = toDocumentRange(textEdit.range, document, virtualCss)

    if (!range) {
      return undefined
    }

    completion.range = range
    completion.insertText = toInsertText(textEdit.newText, item.insertTextFormat)
    const replacementText = document.getText(range)
    const filterText = item.filterText ?? item.label

    completion.filterText = filterText.toLowerCase().startsWith(replacementText.toLowerCase())
      ? replacementText
      : item.filterText
  } else if (item.insertText) {
    completion.insertText = toInsertText(item.insertText, item.insertTextFormat)
  }

  completion.detail = item.detail
  setLazyDocumentation(completion, item.documentation)
  completion.filterText ??= item.filterText
  completion.preselect = item.preselect
  completion.command = item.command
  completion.sortText = `!${item.sortText ?? item.label}`

  if (item.tags?.includes(CompletionItemTag.Deprecated)) {
    completion.tags = [vscode.CompletionItemTag.Deprecated]
  }

  return completion
}

function getTextEdit(item: CssCompletionItem): { newText: string; range: CssRange } | undefined {
  const textEdit = item.textEdit

  if (!textEdit || !('range' in textEdit) || !('newText' in textEdit)) {
    return undefined
  }

  return textEdit
}

function toDocumentRange(
  range: CssRange,
  document: vscode.TextDocument,
  virtualCss: CompletionDocument,
): vscode.Range | undefined {
  const sourceRange = mapVirtualRangeToSourceOffsets(
    virtualCss.document.offsetAt(range.start),
    virtualCss.document.offsetAt(range.end),
    virtualCss.prefixLength,
    virtualCss.sourceStart,
    virtualCss.sourceLength,
  )

  if (!sourceRange) {
    return undefined
  }

  return new vscode.Range(
    document.positionAt(sourceRange.start),
    document.positionAt(sourceRange.end),
  )
}

function toInsertText(text: string, format: number | undefined) {
  return format === InsertTextFormat.Snippet ? new vscode.SnippetString(text) : text
}

function toDocumentation(documentation: Documentation) {
  if (!documentation) {
    return undefined
  }

  if (typeof documentation === 'string') {
    return documentation
  }

  return new vscode.MarkdownString(documentation.value)
}
