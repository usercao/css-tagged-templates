import * as vscode from 'vscode'

import { getTemplateLibraries } from '../config'
import { hostLanguageIds, virtualDocumentScheme } from '../constants'
import { createVirtualCssDocument, type VirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import type { Template, TemplateDocument } from '../template/types'

export function isSupportedDocument(document: vscode.TextDocument) {
  return hostLanguageIds.has(document.languageId)
}

export function getDocumentTemplates(document: vscode.TextDocument, templateCache: TemplateCache) {
  return templateCache.findTemplates(
    getTemplateDocument(document),
    getTemplateLibraries(document.uri),
  )
}

export function getTemplateDocument(
  document: vscode.TextDocument,
  source = document.getText(),
): TemplateDocument {
  return {
    languageId: document.languageId,
    source,
    uri: document.uri.toString(),
    version: document.version,
  }
}

export function toDocumentRangeFromOffsets(
  document: vscode.TextDocument,
  range: { end: number; start: number },
) {
  return new vscode.Range(document.positionAt(range.start), document.positionAt(range.end))
}

export function toOffsetRange(document: vscode.TextDocument, range: vscode.Range) {
  return {
    end: document.offsetAt(range.end),
    start: document.offsetAt(range.start),
  }
}

export function isRangeInsideTemplate(
  range: vscode.Range,
  document: vscode.TextDocument,
  template: Template,
) {
  const start = document.offsetAt(range.start)
  const end = document.offsetAt(range.end)

  return start >= template.bodyStart && end <= template.bodyEnd
}

// Cached templates are immutable per document version, so their virtual documents can be reused.
const virtualCssDocuments = new WeakMap<Template, VirtualCssDocument>()

export function getVirtualCssDocument(
  document: vscode.TextDocument,
  template: Template,
): VirtualCssDocument {
  let virtualCss = virtualCssDocuments.get(template)

  if (!virtualCss) {
    virtualCss = createVirtualCssDocument(
      template,
      `${virtualDocumentScheme}:${document.uri.toString()}?start=${template.bodyStart}`,
      document.version,
    )
    virtualCssDocuments.set(template, virtualCss)
  }

  return virtualCss
}
