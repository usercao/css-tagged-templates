import * as vscode from 'vscode'

import {
  clearConfigurationCache,
  getTemplateLibraries,
  isLanguageFeaturesEnabled,
  isProjectIndexEnabled,
} from './config'
import { warnAboutConflictingExtensions } from './conflictingExtensions'
import {
  extensionDisplayName,
  hostLanguageIds,
  languageFeaturesEnabledConfiguration,
  librariesConfiguration,
  projectIndexEnabledConfiguration,
  validateConfiguration,
} from './constants'
import type { CssLanguageRuntime } from './features/languageRuntime'
import { lazy } from './lazy'
import { mightImportTemplateLibrary } from './libraries/profiles'
import type { ProjectCssIndexRuntime } from './projectIndex/runtime'

const hostDocumentSelector: vscode.DocumentFilter[] = [...hostLanguageIds].map((language) => ({
  language,
}))
const projectIndexDocumentSelector: vscode.DocumentSelector = [
  ...hostDocumentSelector,
  { language: 'css' },
]
// Letters need no trigger characters: VS Code skips trigger characters when the cursor ends a word
// and quick-suggests at the start of a word instead, since template CSS is not tokenized as a string.
const cssCompletionTriggerCharacters = [':', '-', '@']
const diagnosticsDelayMilliseconds = 300
const conflictWarningStateKey = 'conflictingExtensionWarningShown'

export interface ActivationApi {
  readonly whenReady: Promise<void>
}

export function activate(context: vscode.ExtensionContext): ActivationApi {
  const languageRuntime = lazy<CssLanguageRuntime>('CSS language runtime', async () =>
    (await import('./features/languageRuntime')).createCssLanguageRuntime(),
  )
  const projectIndexRuntime = lazy<ProjectCssIndexRuntime>('project CSS index', async () =>
    (await import('./projectIndex/runtime')).createProjectCssIndexRuntime(),
  )
  const templateImportCandidates = new Map<
    string,
    { matches: boolean; profileKey: string; version: number }
  >()
  const diagnosticTimers = new Map<string, ReturnType<typeof setTimeout>>()
  let preloadTimer: ReturnType<typeof setTimeout> | undefined
  let languageFeatureProviders: vscode.Disposable | undefined
  let isDisposed = false
  let hasSettledReady = false
  let rejectReady!: (reason?: unknown) => void
  let resolveReady!: () => void
  const whenReady = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  void whenReady.catch(() => {})

  const settleReady = (error?: unknown) => {
    if (hasSettledReady) {
      return
    }

    hasSettledReady = true

    if (error === undefined) {
      resolveReady()
    } else {
      rejectReady(error)
    }
  }

  const mightContainTemplates = (document: vscode.TextDocument) => {
    if (!isLanguageFeaturesEnabled() || !hostLanguageIds.has(document.languageId)) {
      return false
    }

    const profiles = getTemplateLibraries(document.uri)
    const profileKey = profiles.map((profile) => profile.id).join(',')
    const uri = document.uri.toString()
    const cached = templateImportCandidates.get(uri)

    if (cached && cached.version === document.version && cached.profileKey === profileKey) {
      return cached.matches
    }

    const matches = mightImportTemplateLibrary(document.getText(), profiles)

    templateImportCandidates.set(uri, { matches, profileKey, version: document.version })
    return matches
  }

  const cancelAllDiagnostics = () => {
    for (const timer of diagnosticTimers.values()) {
      clearTimeout(timer)
    }

    diagnosticTimers.clear()
  }

  const cancelDiagnostics = (uri: string) => {
    const timer = diagnosticTimers.get(uri)

    if (timer !== undefined) {
      clearTimeout(timer)
      diagnosticTimers.delete(uri)
    }
  }

  const clearDocument = (document: vscode.TextDocument) => {
    const uri = document.uri.toString()

    cancelDiagnostics(uri)
    languageRuntime.current?.invalidateDocument(uri)
    languageRuntime.current?.deleteDiagnostics(document.uri)
  }

  const refreshDiagnostics = (runtime: CssLanguageRuntime) => {
    for (const document of vscode.workspace.textDocuments) {
      if (mightContainTemplates(document)) {
        runtime.updateDiagnostics(document)
      } else {
        clearDocument(document)
      }
    }
  }

  const preloadLanguageRuntime = (document: vscode.TextDocument | undefined, settle = false) => {
    if (!document || !mightContainTemplates(document)) {
      if (settle) {
        settleReady()
      }
      return
    }

    void languageRuntime.load().then(
      (runtime) => {
        if (isDisposed) {
          return
        }

        refreshDiagnostics(runtime)

        if (settle) {
          settleReady()
        }
      },
      (error: unknown) => {
        languageRuntime.reportError(error)

        if (settle) {
          settleReady(error)
        }
      },
    )
  }

  const preloadProjectIndex = (document: vscode.TextDocument | undefined) => {
    if (document && isProjectIndexEnabled() && mightContainTemplates(document)) {
      void projectIndexRuntime.use((runtime) => runtime.start(), undefined)
    }
  }

  const scheduleDiagnostics = (document: vscode.TextDocument, delay: number) => {
    if (!mightContainTemplates(document)) {
      clearDocument(document)
      return
    }

    const runtime = languageRuntime.current

    if (!runtime) {
      if (vscode.window.activeTextEditor?.document === document) {
        preloadLanguageRuntime(document)
      }
      return
    }

    const uri = document.uri.toString()

    cancelDiagnostics(uri)

    if (delay === 0) {
      runtime.updateDiagnostics(document)
      return
    }

    diagnosticTimers.set(
      uri,
      setTimeout(() => {
        diagnosticTimers.delete(uri)

        if (!isDisposed && !document.isClosed) {
          runtime.updateDiagnostics(document)
        }
      }, delay),
    )
  }

  const withLanguageRuntime = <Result>(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
    fallback: Result,
    callback: (runtime: CssLanguageRuntime) => Result | PromiseLike<Result>,
  ): Result | Promise<Result> =>
    token.isCancellationRequested || !mightContainTemplates(document)
      ? fallback
      : languageRuntime.use(
          (runtime) => (token.isCancellationRequested ? fallback : callback(runtime)),
          fallback,
        )

  const withProjectIndexRuntime = <Result>(
    canHandle: boolean,
    token: vscode.CancellationToken,
    callback: (runtime: ProjectCssIndexRuntime) => Result | PromiseLike<Result>,
  ): Result | undefined | Promise<Result | undefined> =>
    token.isCancellationRequested || !canHandle || !isProjectIndexEnabled()
      ? undefined
      : projectIndexRuntime.use<Result | undefined>(callback, undefined)

  const registerLanguageFeatureProviders = () =>
    vscode.Disposable.from(
      vscode.languages.registerCompletionItemProvider(
        hostDocumentSelector,
        {
          provideCompletionItems: (document, position, token) =>
            withLanguageRuntime(document, token, undefined, (runtime) =>
              runtime.completionProvider.provideCompletionItems(document, position, token),
            ),
          resolveCompletionItem: (item) =>
            languageRuntime.current?.completionProvider.resolveCompletionItem(item) ?? item,
        },
        ...cssCompletionTriggerCharacters,
      ),
      vscode.languages.registerHoverProvider(hostDocumentSelector, {
        provideHover: (document, position, token) =>
          withLanguageRuntime(document, token, undefined, (runtime) =>
            runtime.hoverProvider.provideHover(document, position, token),
          ),
      }),
      vscode.languages.registerCodeActionsProvider(
        hostDocumentSelector,
        {
          provideCodeActions: (document, range, actionContext, token) =>
            withLanguageRuntime(document, token, undefined, (runtime) =>
              runtime.codeActionProvider.provideCodeActions(document, range, actionContext, token),
            ),
        },
        { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
      ),
      vscode.languages.registerColorProvider(hostDocumentSelector, {
        provideDocumentColors: (document, token) =>
          withLanguageRuntime(document, token, undefined, (runtime) =>
            runtime.colorProvider.provideDocumentColors(document, token),
          ),
        provideColorPresentations: (color, colorContext, token) =>
          withLanguageRuntime(
            colorContext.document,
            token,
            [],
            (runtime) =>
              runtime.colorProvider.provideColorPresentations(color, colorContext, token) ?? [],
          ),
      }),
      vscode.languages.registerFoldingRangeProvider(hostDocumentSelector, {
        provideFoldingRanges: (document, foldingContext, token) =>
          withLanguageRuntime(document, token, undefined, (runtime) =>
            runtime.foldingProvider.provideFoldingRanges(document, foldingContext, token),
          ),
      }),
      vscode.languages.registerCompletionItemProvider(
        hostDocumentSelector,
        {
          provideCompletionItems: (document, position, token) =>
            withProjectIndexRuntime(mightContainTemplates(document), token, (runtime) =>
              runtime.provideCompletionItems(document, position, token),
            ),
        },
        ...cssCompletionTriggerCharacters,
      ),
      vscode.languages.registerDefinitionProvider(projectIndexDocumentSelector, {
        provideDefinition: (document, position, token) =>
          withProjectIndexRuntime(isProjectIndexDocument(document), token, (runtime) =>
            runtime.provideDefinition(document, position, token),
          ),
      }),
      vscode.languages.registerHoverProvider(projectIndexDocumentSelector, {
        provideHover: (document, position, token) =>
          withProjectIndexRuntime(isProjectIndexDocument(document), token, (runtime) =>
            runtime.provideHover(document, position, token),
          ),
      }),
      vscode.languages.registerReferenceProvider(projectIndexDocumentSelector, {
        provideReferences: (document, position, referenceContext, token) =>
          withProjectIndexRuntime(isProjectIndexDocument(document), token, (runtime) =>
            runtime.provideReferences(document, position, referenceContext, token),
          ),
      }),
    )

  const enableLanguageFeatures = () => {
    languageFeatureProviders ??= registerLanguageFeatureProviders()
  }

  const disableLanguageFeatures = () => {
    languageFeatureProviders?.dispose()
    languageFeatureProviders = undefined
    cancelAllDiagnostics()
    templateImportCandidates.clear()
    // Disposing the language runtime also removes its diagnostics.
    languageRuntime.reset()
    projectIndexRuntime.reset()
  }

  const checkConflictingExtensions = () =>
    void warnAboutConflictingExtensions({
      isInstalled: (extensionId) => vscode.extensions.getExtension(extensionId) !== undefined,
      markWarned: () => context.globalState.update(conflictWarningStateKey, true),
      openExtension: (extensionId) => vscode.commands.executeCommand('extension.open', extensionId),
      showWarning: (message, ...actions) => vscode.window.showWarningMessage(message, ...actions),
      wasWarned: () => context.globalState.get<boolean>(conflictWarningStateKey, false),
    }).catch((error: unknown) => {
      console.error(`${extensionDisplayName}: unable to check for conflicting extensions.`, error)
    })

  if (isLanguageFeaturesEnabled()) {
    enableLanguageFeatures()
  }

  preloadTimer = setTimeout(() => {
    preloadTimer = undefined
    const activeDocument = vscode.window.activeTextEditor?.document
    preloadLanguageRuntime(activeDocument, true)
    preloadProjectIndex(activeDocument)
    checkConflictingExtensions()
  }, 0)

  context.subscriptions.push(
    vscode.extensions.onDidChange(checkConflictingExtensions),
    vscode.workspace.onDidChangeTextDocument((event) => {
      scheduleDiagnostics(event.document, diagnosticsDelayMilliseconds)
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      templateImportCandidates.delete(document.uri.toString())
      clearDocument(document)
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      scheduleDiagnostics(document, 0)
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        scheduleDiagnostics(editor.document, 0)
        preloadProjectIndex(editor.document)
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      // Folder configurations are cached by folder URI, which a removed and re-added folder reuses.
      clearConfigurationCache()
      templateImportCandidates.clear()

      const runtime = languageRuntime.current

      if (runtime) {
        refreshDiagnostics(runtime)
      }
    }),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(languageFeaturesEnabledConfiguration)) {
        clearConfigurationCache()

        if (isLanguageFeaturesEnabled()) {
          enableLanguageFeatures()
          preloadLanguageRuntime(vscode.window.activeTextEditor?.document)
          preloadProjectIndex(vscode.window.activeTextEditor?.document)
        } else {
          disableLanguageFeatures()
        }

        return
      }

      if (event.affectsConfiguration(projectIndexEnabledConfiguration)) {
        clearConfigurationCache()

        if (isProjectIndexEnabled()) {
          preloadProjectIndex(vscode.window.activeTextEditor?.document)
        } else {
          projectIndexRuntime.reset()
        }
      }

      const librariesChanged = event.affectsConfiguration(librariesConfiguration)

      if (!librariesChanged && !event.affectsConfiguration(validateConfiguration)) {
        return
      }

      clearConfigurationCache()

      if (librariesChanged) {
        templateImportCandidates.clear()
      }

      const runtime = languageRuntime.current

      if (!runtime) {
        preloadLanguageRuntime(vscode.window.activeTextEditor?.document)
        return
      }

      if (librariesChanged) {
        runtime.clearTemplateCache()
      }

      refreshDiagnostics(runtime)
    }),
    new vscode.Disposable(() => {
      isDisposed = true

      if (preloadTimer !== undefined) {
        clearTimeout(preloadTimer)
      }

      languageFeatureProviders?.dispose()
      cancelAllDiagnostics()
      settleReady(
        new Error(
          `${extensionDisplayName}: the CSS language runtime was disposed before initialization.`,
        ),
      )
      languageRuntime.dispose()
      projectIndexRuntime.dispose()
    }),
  )

  return { whenReady }
}

function isProjectIndexDocument(document: vscode.TextDocument) {
  return document.languageId === 'css' || hostLanguageIds.has(document.languageId)
}
