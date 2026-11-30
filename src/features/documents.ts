import * as vscode from 'vscode'

import { getTemplateLibraries } from '../config'
import { hostLanguageIds } from '../constants'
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
