import * as vscode from 'vscode'
import { type Color as CssColor } from 'vscode-css-languageservice'

import {
  getMappedCssColorPresentations,
  getMappedCssColors,
  type MappedCssColorPresentation,
} from '../css/colors'
import { getLanguageService } from '../css/service'
import { getVirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import {
  isSupportedDocument,
  getDocumentTemplates,
  toDocumentRangeFromOffsets,
  toOffsetRange,
  isRangeInsideTemplate,
} from './documents'

export class CssColorProvider implements vscode.DocumentColorProvider {
  constructor(private readonly templateCache = new TemplateCache()) {}

  provideDocumentColors(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
  ): vscode.ColorInformation[] | undefined {
    if (token.isCancellationRequested || !isSupportedDocument(document)) {
      return undefined
    }

    const colors: vscode.ColorInformation[] = []

    for (const template of getDocumentTemplates(document, this.templateCache)) {
      const virtualCss = getVirtualCssDocument(template)

      for (const color of getMappedCssColors(getLanguageService(template.dialect), virtualCss)) {
        if (token.isCancellationRequested) {
          return undefined
        }

        colors.push(
          new vscode.ColorInformation(
            toDocumentRangeFromOffsets(document, color.range),
            toVscodeColor(color.color),
          ),
        )
      }
    }

    return token.isCancellationRequested ? undefined : colors
  }

  provideColorPresentations(
    color: vscode.Color,
    context: { document: vscode.TextDocument; range: vscode.Range },
    token: vscode.CancellationToken,
  ): vscode.ColorPresentation[] | undefined {
    if (token.isCancellationRequested || !isSupportedDocument(context.document)) {
      return undefined
    }

    const sourceRange = toOffsetRange(context.document, context.range)

    for (const template of getDocumentTemplates(context.document, this.templateCache)) {
      if (!isRangeInsideTemplate(context.range, context.document, template)) {
        continue
      }

      const virtualCss = getVirtualCssDocument(template)
      const isKnownColorRange = getMappedCssColors(
        getLanguageService(template.dialect),
        virtualCss,
      ).some((knownColor) => isSameOffsetRange(knownColor.range, sourceRange))

      if (!isKnownColorRange) {
        continue
      }

      const presentations = getMappedCssColorPresentations(
        getLanguageService(template.dialect),
        toCssColor(color),
        sourceRange,
        virtualCss,
      ).map((presentation) => toVscodeColorPresentation(context.document, presentation))

      return token.isCancellationRequested ? undefined : presentations
    }

    return []
  }
}

function isSameOffsetRange(
  left: { end: number; start: number },
  right: { end: number; start: number },
) {
  return left.start === right.start && left.end === right.end
}

function toVscodeColor(color: CssColor) {
  return new vscode.Color(color.red, color.green, color.blue, color.alpha)
}

function toCssColor(color: vscode.Color): CssColor {
  return {
    alpha: color.alpha,
    blue: color.blue,
    green: color.green,
    red: color.red,
  }
}

function toVscodeColorPresentation(
  document: vscode.TextDocument,
  presentation: MappedCssColorPresentation,
) {
  const colorPresentation = new vscode.ColorPresentation(presentation.label)

  colorPresentation.textEdit = vscode.TextEdit.replace(
    toDocumentRangeFromOffsets(document, presentation.textEdit.range),
    presentation.textEdit.newText,
  )
  colorPresentation.additionalTextEdits = presentation.additionalTextEdits?.map((textEdit) =>
    vscode.TextEdit.replace(toDocumentRangeFromOffsets(document, textEdit.range), textEdit.newText),
  )

  return colorPresentation
}
