import * as vscode from 'vscode'
import { type Diagnostic as CssDiagnostic } from 'vscode-css-languageservice'

import { getTemplateLibraries, isCssValidationEnabled } from '../config'
import { diagnosticSource } from '../constants'
import { getMappedCssDiagnostics, type MappedCssDiagnostic } from '../css/diagnostics'
import { getLanguageService } from '../css/service'
import { getVirtualCssDocument } from '../css/virtualDocument'
import { TemplateCache } from '../template/cache'
import { getTemplateDocument, isSupportedDocument } from './documents'

export class CssDiagnosticProvider {
  constructor(
    private readonly templateCache: TemplateCache,
    private readonly diagnostics: vscode.DiagnosticCollection,
  ) {}

  updateDocument(document: vscode.TextDocument): void {
    if (!isSupportedDocument(document) || !isCssValidationEnabled(document.uri)) {
      this.diagnostics.delete(document.uri)
      return
    }

    const source = document.getText()
    const templates = this.templateCache.findTemplates(
      getTemplateDocument(document, source),
      getTemplateLibraries(document.uri),
    )
    const mappedDiagnostics = templates.flatMap((template) => {
      const virtualCss = getVirtualCssDocument(template)

      return getMappedCssDiagnostics(getLanguageService(template.dialect), virtualCss)
    })

    if (mappedDiagnostics.length === 0) {
      this.diagnostics.delete(document.uri)
      return
    }

    this.diagnostics.set(
      document.uri,
      mappedDiagnostics.map((diagnostic) => toDiagnostic(document, diagnostic)),
    )
  }
}

function toDiagnostic(
  document: vscode.TextDocument,
  mappedDiagnostic: MappedCssDiagnostic,
): vscode.Diagnostic {
  const diagnostic = new vscode.Diagnostic(
    new vscode.Range(
      document.positionAt(mappedDiagnostic.range.start),
      document.positionAt(mappedDiagnostic.range.end),
    ),
    mappedDiagnostic.diagnostic.message,
    toDiagnosticSeverity(mappedDiagnostic.diagnostic),
  )

  diagnostic.code = mappedDiagnostic.diagnostic.code
  diagnostic.source = diagnosticSource

  return diagnostic
}

function toDiagnosticSeverity(diagnostic: CssDiagnostic) {
  switch (diagnostic.severity) {
    case 1:
      return vscode.DiagnosticSeverity.Error
    case 2:
      return vscode.DiagnosticSeverity.Warning
    case 3:
      return vscode.DiagnosticSeverity.Information
    case 4:
      return vscode.DiagnosticSeverity.Hint
    default:
      return vscode.DiagnosticSeverity.Warning
  }
}
