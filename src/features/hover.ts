import * as vscode from 'vscode'
import {
  type Hover as CssHover,
  type MarkedString,
  type MarkupContent,
} from 'vscode-css-languageservice'

import { getTemplateLibraries } from '../config'
import { getMappedCssHover } from '../css/hover'
import { getLanguageService } from '../css/service'
import { getVirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import { getTemplateDocument } from './documents'

export class CssHoverProvider implements vscode.HoverProvider {
  constructor(private readonly templateCache = new TemplateCache()) {}

  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): vscode.Hover | undefined {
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

    if (!template) {
      return undefined
    }

    const hover = getMappedCssHover(
      getLanguageService(template.dialect),
      cursorOffset,
      getVirtualCssDocument(template),
    )

    if (!hover || token.isCancellationRequested) {
      return undefined
    }

    return new vscode.Hover(
      toHoverContents(hover.contents),
      new vscode.Range(
        document.positionAt(hover.range.start),
        document.positionAt(hover.range.end),
      ),
    )
  }
}

function toHoverContents(contents: CssHover['contents']): vscode.MarkdownString[] {
  const entries = Array.isArray(contents) ? contents : [contents]

  return entries.map((entry) => toHoverMarkdownString(entry))
}

function toHoverMarkdownString(content: MarkedString | MarkupContent): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString()

  if (typeof content === 'string') {
    return markdown.appendMarkdown(content)
  }

  if ('kind' in content) {
    return content.kind === 'markdown'
      ? markdown.appendMarkdown(content.value)
      : markdown.appendText(content.value)
  }

  return markdown.appendCodeblock(content.value, content.language)
}
