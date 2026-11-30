import * as vscode from 'vscode'

import { diagnosticSource } from '../constants'
import { sharedTemplateCache } from '../template/cache'
import { CssCodeActionProvider } from './codeActions'
import { CssColorProvider } from './colors'
import { CssCompletionProvider } from './completion'
import { CssDiagnosticProvider } from './diagnostics'
import { CssFoldingProvider } from './folding'
import { CssHoverProvider } from './hover'

export interface CssLanguageRuntime extends vscode.Disposable {
  readonly codeActionProvider: CssCodeActionProvider
  readonly colorProvider: CssColorProvider
  readonly completionProvider: CssCompletionProvider
  readonly foldingProvider: CssFoldingProvider
  readonly hoverProvider: CssHoverProvider
  clearTemplateCache(): void
  deleteDiagnostics(uri: vscode.Uri): void
  invalidateDocument(uri: string): void
  updateDiagnostics(document: vscode.TextDocument): void
}

export function createCssLanguageRuntime(): CssLanguageRuntime {
  const templateCache = sharedTemplateCache
  const completionProvider = new CssCompletionProvider(templateCache)
  const hoverProvider = new CssHoverProvider(templateCache)
  const diagnostics = vscode.languages.createDiagnosticCollection(diagnosticSource)
  const diagnosticProvider = new CssDiagnosticProvider(templateCache, diagnostics)
  const codeActionProvider = new CssCodeActionProvider(templateCache)
  const colorProvider = new CssColorProvider(templateCache)
  const foldingProvider = new CssFoldingProvider(templateCache)

  const updateDiagnostics = (document: vscode.TextDocument) => {
    diagnosticProvider.updateDocument(document)
  }

  return {
    codeActionProvider,
    colorProvider,
    completionProvider,
    foldingProvider,
    hoverProvider,
    clearTemplateCache: () => templateCache.clear(),
    deleteDiagnostics: (uri) => diagnostics.delete(uri),
    dispose: () => {
      templateCache.clear()
      diagnostics.dispose()
    },
    invalidateDocument: (uri) => templateCache.invalidateDocument(uri),
    updateDiagnostics,
  }
}

// Integration tests construct these providers directly to test them without the lazy runtime.
export { CssCodeActionProvider, CssColorProvider, CssCompletionProvider, CssHoverProvider }
