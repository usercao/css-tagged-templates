import * as vscode from 'vscode'
import {
  type CodeAction as CssCodeAction,
  type CodeActionContext as CssCodeActionContext,
  type Diagnostic as CssDiagnostic,
  type Range as CssRange,
} from 'vscode-css-languageservice'

import { getTemplateLibraries, isCssValidationEnabled } from '../config'
import { diagnosticSource } from '../constants'
import { mapVirtualCssCodeAction } from '../css/codeActions'
import { getMappedCssDiagnostics, type MappedCssDiagnostic } from '../css/diagnostics'
import { getLanguageService, getStylesheet } from '../css/service'
import { type VirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import { getVirtualCssDocument, getTemplateDocument, isRangeInsideTemplate } from './documents'

export class CssCodeActionProvider implements vscode.CodeActionProvider {
  constructor(private readonly templateCache = new TemplateCache()) {}

  provideCodeActions(
    document: vscode.TextDocument,
    range: vscode.Range,
    context: vscode.CodeActionContext,
    token: vscode.CancellationToken,
  ): vscode.CodeAction[] | undefined {
    if (token.isCancellationRequested || !isCssValidationEnabled(document.uri)) {
      return undefined
    }

    const source = document.getText()
    const templates = this.templateCache.findTemplates(
      getTemplateDocument(document, source),
      getTemplateLibraries(document.uri),
    )
    const actions: vscode.CodeAction[] = []

    for (const template of templates) {
      if (!isRangeInsideTemplate(range, document, template)) {
        continue
      }

      const virtualCss = getVirtualCssDocument(document, template)
      const languageService = getLanguageService(template.dialect)
      const mappedDiagnostics = getMappedCssDiagnostics(languageService, virtualCss)
      const diagnostics = getMatchingDiagnostics(document, mappedDiagnostics, context.diagnostics)

      if (diagnostics.length === 0) {
        continue
      }

      const stylesheet = getStylesheet(languageService, virtualCss.document)
      const virtualRange = getVirtualTemplateRange(virtualCss)
      const cssContext: CssCodeActionContext = {
        diagnostics: diagnostics.map(({ virtualDiagnostic }) => virtualDiagnostic),
      }
      const cssActions = languageService.doCodeActions2(
        virtualCss.document,
        virtualRange,
        cssContext,
        stylesheet,
      )

      for (const cssAction of cssActions) {
        const mappedAction = mapVirtualCssCodeAction(cssAction, virtualCss)
        const actionDiagnostics = getActionDiagnostics(cssAction, diagnostics)

        if (!mappedAction || actionDiagnostics.length === 0) {
          continue
        }

        const action = new vscode.CodeAction(
          mappedAction.title,
          toCodeActionKind(mappedAction.kind),
        )
        const edit = new vscode.WorkspaceEdit()

        for (const textEdit of mappedAction.edits) {
          edit.replace(
            document.uri,
            new vscode.Range(
              document.positionAt(textEdit.range.start),
              document.positionAt(textEdit.range.end),
            ),
            textEdit.newText,
          )
        }

        action.diagnostics = actionDiagnostics
        action.edit = edit
        action.isPreferred = mappedAction.isPreferred
        actions.push(action)
      }
    }

    return token.isCancellationRequested ? undefined : actions
  }
}

function getMatchingDiagnostics(
  document: vscode.TextDocument,
  mappedDiagnostics: readonly MappedCssDiagnostic[],
  diagnostics: readonly vscode.Diagnostic[],
) {
  return mappedDiagnostics.flatMap((mappedDiagnostic) => {
    const sourceRange = new vscode.Range(
      document.positionAt(mappedDiagnostic.range.start),
      document.positionAt(mappedDiagnostic.range.end),
    )
    const matchingDiagnostic = diagnostics.find(
      (diagnostic) =>
        diagnostic.source === diagnosticSource &&
        diagnostic.code === mappedDiagnostic.diagnostic.code &&
        diagnostic.message === mappedDiagnostic.diagnostic.message &&
        diagnostic.range.isEqual(sourceRange),
    )

    return matchingDiagnostic
      ? [{ sourceDiagnostic: matchingDiagnostic, virtualDiagnostic: mappedDiagnostic.diagnostic }]
      : []
  })
}

function getActionDiagnostics(
  action: CssCodeAction,
  diagnostics: readonly { sourceDiagnostic: vscode.Diagnostic; virtualDiagnostic: CssDiagnostic }[],
) {
  if (!action.diagnostics || action.diagnostics.length === 0) {
    return []
  }

  return diagnostics.flatMap(({ sourceDiagnostic, virtualDiagnostic }) =>
    action.diagnostics?.some((actionDiagnostic) =>
      isSameCssDiagnostic(actionDiagnostic, virtualDiagnostic),
    )
      ? [sourceDiagnostic]
      : [],
  )
}

function isSameCssDiagnostic(left: CssDiagnostic, right: CssDiagnostic) {
  return (
    left.code === right.code &&
    left.message === right.message &&
    left.range.start.line === right.range.start.line &&
    left.range.start.character === right.range.start.character &&
    left.range.end.line === right.range.end.line &&
    left.range.end.character === right.range.end.character
  )
}

function getVirtualTemplateRange(virtualCss: VirtualCssDocument): CssRange {
  const start = virtualCss.prefixLength
  const end = start + virtualCss.template.maskedBody.length

  return {
    start: virtualCss.document.positionAt(start),
    end: virtualCss.document.positionAt(end),
  }
}

function toCodeActionKind(kind: string | undefined) {
  return kind === 'quickfix' ? vscode.CodeActionKind.QuickFix : undefined
}
