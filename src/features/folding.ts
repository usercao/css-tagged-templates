import * as vscode from 'vscode'

import { getTemplateLibraries } from '../config'
import { getCssFoldingRanges, type CssFoldingRange } from '../css/folding'
import { getVirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import { getTemplateDocument } from './documents'

export class CssFoldingProvider implements vscode.FoldingRangeProvider {
  constructor(private readonly templateCache = new TemplateCache()) {}

  provideFoldingRanges(
    document: vscode.TextDocument,
    _context: vscode.FoldingContext,
    token: vscode.CancellationToken,
  ): vscode.FoldingRange[] | undefined {
    if (token.isCancellationRequested) {
      return undefined
    }

    const source = document.getText()
    const templates = this.templateCache.findTemplates(
      getTemplateDocument(document, source),
      getTemplateLibraries(document.uri),
    )
    const ranges: vscode.FoldingRange[] = []

    for (const template of templates) {
      if (token.isCancellationRequested) {
        return undefined
      }

      ranges.push(
        ...getCssFoldingRanges(
          getVirtualCssDocument(template),
          (offset) => document.positionAt(offset).line,
        ).map(
          (range) =>
            new vscode.FoldingRange(range.start, range.end, toFoldingRangeKind(range.kind)),
        ),
      )
    }

    return ranges
  }
}

function toFoldingRangeKind(kind: CssFoldingRange['kind']) {
  switch (kind) {
    case 'comment':
      return vscode.FoldingRangeKind.Comment
    case 'region':
      return vscode.FoldingRangeKind.Region
    default:
      return undefined
  }
}
