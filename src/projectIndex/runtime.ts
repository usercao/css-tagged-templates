import { posix } from 'node:path'

import * as vscode from 'vscode'

import { getTemplateLibraries } from '../config'
import {
  configurationSection,
  extensionDisplayName,
  hostLanguageIds,
  librariesConfiguration,
} from '../constants'
import { isCssOffsetProtected } from '../css/scanner'
import { getTemplateDocument } from '../features/documents'
import type { TemplateLibraryProfile } from '../libraries/profiles'
import { sharedTemplateCache } from '../template/cache'
import type { Template } from '../template/types'
import {
  findCssCustomPropertyAtOffset,
  getCustomPropertyCompletionContext,
  getProjectFileLanguageId,
  isCssFile,
  isProjectIndexablePath,
  projectIndexFileExtensions,
  ProjectCssIndex,
  type IndexedCssCustomProperty,
  type ProjectIndexDocument,
} from './projectCssIndex'

const projectIndexFilePattern = `**/*.{${projectIndexFileExtensions.join(',')}}`
const defaultExcludedFolders = [
  '.git',
  '.next',
  '.vscode-test',
  'build',
  'coverage',
  'dist',
  'node_modules',
]
const defaultExcludeGlobs = defaultExcludedFolders.map((folder) => `**/${folder}/**`)
const excludedProjectPathExpression = new RegExp(
  `(?:^|/)(?:${defaultExcludedFolders.map((folder) => folder.replace('.', '\\.')).join('|')})(?:/|$)`,
)
const projectIndexDocumentUpdateDelayMilliseconds = 150
const projectIndexMaxFileBytes = 512 * 1024
const projectIndexMaxFiles = 2_000
const projectIndexMaxTotalBytes = 16 * 1024 * 1024
const projectIndexReadConcurrency = 16
const textDecoder = new TextDecoder()

export interface ProjectCssIndexRuntime extends vscode.Disposable {
  readonly whenReady: Promise<void>
  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.CompletionList | undefined>
  provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Definition | undefined>
  provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Hover | undefined>
  provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.ReferenceContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.Location[] | undefined>
  start(): void
}

type ProjectIndexLimitReason = 'file-count' | 'file-size' | 'total-size'

export function createProjectCssIndexRuntime(): ProjectCssIndexRuntime {
  return new WorkspaceProjectCssIndexRuntime()
}

class WorkspaceProjectCssIndexRuntime implements ProjectCssIndexRuntime {
  private readonly indexedFileSizes = new Map<string, number>()
  /** Open documents whose index entry matches this `languageId:version`, so requests can skip them. */
  private readonly indexedDocumentVersions = new Map<string, string>()
  private readonly index = new ProjectCssIndex()
  private readonly pendingDocumentUpdates = new Map<string, vscode.TextDocument>()
  private readonly pendingUriUpdates = new Map<string, vscode.Uri>()
  private readonly ready: Promise<void>
  private readonly statusBarItem = vscode.window.createStatusBarItem(
    `${configurationSection}.projectIndex`,
    vscode.StatusBarAlignment.Right,
    10,
  )
  private readonly subscriptions: vscode.Disposable[] = []
  private readonly templateCache = sharedTemplateCache
  private hasFinishedInitialScan = false
  private indexedTotalBytes = 0
  private isDisposed = false
  private isLimited = false
  private limitReason: ProjectIndexLimitReason | undefined
  private isStarted = false
  private pendingUpdateTimer: ReturnType<typeof setTimeout> | undefined
  private resolveReady!: () => void
  private scanCancellation: vscode.CancellationTokenSource | undefined
  private scanGeneration = 0

  constructor() {
    this.ready = new Promise<void>((resolve) => {
      this.resolveReady = resolve
    })
    this.statusBarItem.tooltip = `${extensionDisplayName} indexes up to ${projectIndexMaxFiles.toLocaleString()} CSS, JS, and TS files for project CSS custom properties.`

    const watcher = vscode.workspace.createFileSystemWatcher(projectIndexFilePattern)

    this.subscriptions.push(
      watcher,
      watcher.onDidCreate((uri) => this.queueUriUpdate(uri)),
      watcher.onDidChange((uri) => this.queueUriUpdate(uri)),
      watcher.onDidDelete((uri) => this.deleteUri(uri)),
      vscode.workspace.onDidChangeTextDocument((event) => this.queueDocumentUpdate(event.document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.restoreClosedDocument(document)),
      vscode.workspace.onDidRenameFiles((event) => {
        for (const file of event.files) {
          void this.handleRename(file.oldUri, file.newUri)
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.restart()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(librariesConfiguration)) {
          this.restart()
        }
      }),
    )
  }

  get whenReady(): Promise<void> {
    return this.ready
  }

  dispose(): void {
    if (this.isDisposed) {
      return
    }

    this.isDisposed = true
    this.scanCancellation?.cancel()
    this.scanCancellation?.dispose()

    if (this.pendingUpdateTimer !== undefined) {
      clearTimeout(this.pendingUpdateTimer)
    }

    this.pendingDocumentUpdates.clear()
    this.pendingUriUpdates.clear()
    this.indexedFileSizes.clear()
    this.indexedDocumentVersions.clear()
    this.indexedTotalBytes = 0
    this.index.clear()
    this.statusBarItem.dispose()
    this.subscriptions.forEach((subscription) => subscription.dispose())
    this.finishInitialScan()
  }

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.CompletionList | undefined> {
    if (token.isCancellationRequested || !isHostDocument(document)) {
      return undefined
    }

    const offset = document.offsetAt(position)
    const template = this.findTemplate(document, offset)

    if (!template || token.isCancellationRequested) {
      return undefined
    }

    const customPropertyContext = getCustomPropertyCompletionContext(
      template.maskedBody,
      offset - template.bodyStart,
    )

    if (!customPropertyContext) {
      return undefined
    }

    if (!(await this.prepare(document, token))) {
      return undefined
    }

    return this.getCustomPropertyCompletions(document, offset, customPropertyContext, token)
  }

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Definition | undefined> {
    const tokenAtPosition = this.getCustomPropertyAtPosition(document, position)

    if (!tokenAtPosition || token.isCancellationRequested) {
      return undefined
    }

    if (!(await this.prepare(document, token))) {
      return undefined
    }

    const definitions = this.getDefinitions(tokenAtPosition.name, document)

    return this.toLocations(definitions, token)
  }

  async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.Hover | undefined> {
    const tokenAtPosition = this.getCustomPropertyAtPosition(document, position)

    if (!tokenAtPosition || token.isCancellationRequested) {
      return undefined
    }

    if (!(await this.prepare(document, token))) {
      return undefined
    }

    const definitions = this.getDefinitions(tokenAtPosition.name, document)
    const firstDefinition = definitions[0]

    if (!firstDefinition) {
      return undefined
    }

    const contents = new vscode.MarkdownString()
    const sourceLabel = definitions.length === 1 ? 'Defined in' : 'Preferred definition in'

    contents.appendMarkdown(`**${escapeMarkdown(tokenAtPosition.name)}**\n\n`)
    contents.appendMarkdown(`${sourceLabel} \`${escapeMarkdown(firstDefinition.relativePath)}\`.`)

    if (definitions.length > 1) {
      contents.appendMarkdown(
        `\n\n${definitions.length - 1} additional definition(s) are available.`,
      )
    }

    return new vscode.Hover(
      contents,
      new vscode.Range(
        document.positionAt(tokenAtPosition.start),
        document.positionAt(tokenAtPosition.end),
      ),
    )
  }

  async provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.ReferenceContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.Location[] | undefined> {
    const tokenAtPosition = this.getCustomPropertyAtPosition(document, position)

    if (!tokenAtPosition || token.isCancellationRequested) {
      return undefined
    }

    if (!(await this.prepare(document, token))) {
      return undefined
    }

    return this.toLocations(
      this.index.getReferences(tokenAtPosition.name, context.includeDeclaration),
      token,
    )
  }

  start(): void {
    if (this.isDisposed || this.isStarted) {
      return
    }

    this.isStarted = true
    this.restart()
  }

  /** Starts the index, brings the requesting document up to date, and waits for the first scan. */
  private async prepare(
    document: vscode.TextDocument,
    token: vscode.CancellationToken,
  ): Promise<boolean> {
    this.start()
    this.indexTextDocument(document)
    await this.flushPendingUpdates()

    return this.waitForInitialIndex(token)
  }

  private getDefinitions(name: string, document: vscode.TextDocument) {
    return this.index.getDefinitions(name, document.uri.toString(), this.resolveCssImport)
  }

  private deleteUri(uri: vscode.Uri): void {
    if (!this.isStarted || !isIndexableUri(uri)) {
      return
    }

    const uriKey = uri.toString()
    this.pendingDocumentUpdates.delete(uriKey)
    this.pendingUriUpdates.delete(uriKey)
    this.deleteIndexedDocument(uriKey)
    this.templateCache.invalidateDocument(uriKey)

    if (this.isLimited) {
      this.restart()
    }
  }

  private finishInitialScan(): void {
    if (!this.hasFinishedInitialScan) {
      this.hasFinishedInitialScan = true
      this.resolveReady()
    }
  }

  private async flushPendingUpdates(): Promise<void> {
    this.pendingUpdateTimer = undefined

    for (const document of this.pendingDocumentUpdates.values()) {
      this.indexTextDocument(document)
    }

    const uriUpdates = [...this.pendingUriUpdates.values()].map((uri) => this.indexUri(uri))

    this.pendingDocumentUpdates.clear()
    this.pendingUriUpdates.clear()
    await Promise.all(uriUpdates)
  }

  private getCustomPropertyAtPosition(document: vscode.TextDocument, position: vscode.Position) {
    const source = document.getText()
    const offset = document.offsetAt(position)

    if (isCssDocument(document)) {
      return isCssOffsetProtected(source, offset)
        ? undefined
        : findCssCustomPropertyAtOffset(source, offset)
    }

    if (!isHostDocument(document)) {
      return undefined
    }

    const template = this.findTemplate(document, offset)

    if (!template) {
      return undefined
    }

    const offsetInTemplate = offset - template.bodyStart

    if (isCssOffsetProtected(template.maskedBody, offsetInTemplate, template.dialect === 'scss')) {
      return undefined
    }

    const token = findCssCustomPropertyAtOffset(template.maskedBody, offsetInTemplate)

    return token
      ? {
          ...token,
          end: template.bodyStart + token.end,
          start: template.bodyStart + token.start,
        }
      : undefined
  }

  private getCustomPropertyCompletions(
    document: vscode.TextDocument,
    offset: number,
    completionContext: { hasClosingParenthesis: boolean; prefix: string },
    token: vscode.CancellationToken,
  ): vscode.CompletionList | undefined {
    if (token.isCancellationRequested) {
      return undefined
    }

    const candidates = this.index
      .getCustomPropertyCandidates(document.uri.toString(), this.resolveCssImport)
      .filter((candidate) => candidate.definition.name.startsWith(completionContext.prefix))
    const range = new vscode.Range(
      document.positionAt(offset - completionContext.prefix.length),
      document.positionAt(offset),
    )

    return new vscode.CompletionList(
      candidates.map(({ definition, priority }, index) => {
        const item = new vscode.CompletionItem(
          `var(${definition.name})`,
          vscode.CompletionItemKind.Variable,
        )

        item.detail = `CSS custom property from ${definition.relativePath}`
        item.documentation = new vscode.MarkdownString(`Defined in \`${definition.relativePath}\`.`)
        item.filterText = definition.name
        item.insertText = `${definition.name}${completionContext.hasClosingParenthesis ? '' : ')'}`
        item.range = range
        item.sortText = `!project-token-${priority}-${String(index).padStart(4, '0')}`
        return item
      }),
      true,
    )
  }

  private findTemplate(document: vscode.TextDocument, offset: number): Template | undefined {
    return this.templateCache.findTemplate(
      getTemplateDocument(document),
      offset,
      getTemplateLibraries(document.uri),
    )
  }

  private indexTextDocument(document: vscode.TextDocument): void {
    const uri = document.uri.toString()

    if (!isIndexableDocument(document)) {
      this.deleteIndexedDocument(uri)
      return
    }

    const version = `${document.languageId}:${document.version}`

    if (this.indexedDocumentVersions.get(uri) === version) {
      return
    }

    const templateLibraries = getTemplateLibraries(document.uri)
    const source = document.getText()
    // The shared cache is already warm for open documents and keeps their templates while the
    // code does not parse, so custom properties do not drop out of the index while typing.
    const templates = isHostDocument(document)
      ? this.templateCache.findTemplates(getTemplateDocument(document, source), templateLibraries)
      : undefined

    if (
      this.indexDocument(
        toProjectIndexDocument(document, source),
        templateLibraries,
        Buffer.byteLength(source, 'utf8'),
        templates,
      )
    ) {
      this.indexedDocumentVersions.set(uri, version)
    } else {
      this.showLimitedStatus()
    }
  }

  private deleteIndexedDocument(uri: string): void {
    this.indexedDocumentVersions.delete(uri)
    const previousSize = this.indexedFileSizes.get(uri)

    if (previousSize !== undefined) {
      this.indexedFileSizes.delete(uri)
      this.indexedTotalBytes -= previousSize
    }

    this.index.deleteDocument(uri)
  }

  private indexDocument(
    document: ProjectIndexDocument,
    templateLibraries: readonly TemplateLibraryProfile[],
    byteLength: number,
    templates?: readonly Template[],
  ): boolean {
    const previousSize = this.indexedFileSizes.get(document.uri)
    const indexedFileCount = this.indexedFileSizes.size + (previousSize === undefined ? 1 : 0)
    const indexedTotalBytes = this.indexedTotalBytes - (previousSize ?? 0) + byteLength

    if (
      byteLength > projectIndexMaxFileBytes ||
      indexedFileCount > projectIndexMaxFiles ||
      indexedTotalBytes > projectIndexMaxTotalBytes
    ) {
      this.deleteIndexedDocument(document.uri)
      this.markLimited(
        byteLength > projectIndexMaxFileBytes
          ? 'file-size'
          : indexedFileCount > projectIndexMaxFiles
            ? 'file-count'
            : 'total-size',
      )
      return false
    }

    this.indexedDocumentVersions.delete(document.uri)
    this.index.updateDocument(document, templateLibraries, templates)
    this.indexedFileSizes.set(document.uri, byteLength)
    this.indexedTotalBytes = indexedTotalBytes
    return true
  }

  private async indexUri(uri: vscode.Uri): Promise<void> {
    if (this.isDisposed || !this.isStarted || !isIndexableUri(uri)) {
      return
    }

    const openDocument = vscode.workspace.textDocuments.find(
      (document) => document.uri.toString() === uri.toString(),
    )

    if (openDocument) {
      this.indexTextDocument(openDocument)
      return
    }

    if ((await this.readAndIndex(uri)) === 'limited') {
      this.showLimitedStatus()
    }
  }

  /**
   * Reads a file from disk and indexes it. Files over the size limit, or that would exceed the
   * index limits, are left out of the index.
   */
  private async readAndIndex(
    uri: vscode.Uri,
    isCurrent: () => boolean = () => true,
  ): Promise<'indexed' | 'limited' | 'skipped'> {
    try {
      const stat = await vscode.workspace.fs.stat(uri)

      if (stat.size > projectIndexMaxFileBytes) {
        this.deleteIndexedDocument(uri.toString())
        this.markLimited('file-size')
        return 'limited'
      }

      const source = textDecoder.decode(await vscode.workspace.fs.readFile(uri))

      if (!isCurrent()) {
        return 'skipped'
      }

      return this.indexDocument(
        toProjectIndexDocumentFromUri(uri, source),
        getTemplateLibraries(uri),
        stat.size,
      )
        ? 'indexed'
        : 'limited'
    } catch {
      this.deleteIndexedDocument(uri.toString())
      return 'skipped'
    }
  }

  private async indexWorkspace(token: vscode.CancellationToken, generation: number): Promise<void> {
    const workspaceFolders = vscode.workspace.workspaceFolders

    if (!workspaceFolders || workspaceFolders.length === 0) {
      return
    }

    const uris = await vscode.workspace.findFiles(
      projectIndexFilePattern,
      getProjectIndexExcludePattern(),
      projectIndexMaxFiles + 1,
      token,
    )

    if (!this.isCurrentScan(generation, token)) {
      return
    }

    if (uris.length > projectIndexMaxFiles) {
      this.markLimited('file-count')
    }

    const pendingUris = uris.slice(0, projectIndexMaxFiles)
    const totalFiles = pendingUris.length
    const isCurrent = () => this.isCurrentScan(generation, token)
    let nextUriIndex = 0
    // File reads dominate the scan, so several run at once; indexing itself stays synchronous.
    const indexPendingUris = async () => {
      while (nextUriIndex < pendingUris.length && isCurrent()) {
        const uri = pendingUris[nextUriIndex]

        nextUriIndex += 1

        if (
          (await this.readAndIndex(uri, isCurrent)) === 'indexed' &&
          this.indexedFileSizes.size % 50 === 0
        ) {
          this.showIndexingStatus(this.indexedFileSizes.size, totalFiles)
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(projectIndexReadConcurrency, totalFiles) }, indexPendingUris),
    )

    if (!this.isCurrentScan(generation, token)) {
      return
    }

    for (const document of vscode.workspace.textDocuments) {
      if (isIndexableDocument(document)) {
        this.indexTextDocument(document)
      }
    }
  }

  private isCurrentScan(generation: number, token: vscode.CancellationToken): boolean {
    return !this.isDisposed && !token.isCancellationRequested && generation === this.scanGeneration
  }

  private queueDocumentUpdate(document: vscode.TextDocument): void {
    if (!this.isStarted || !isIndexableDocument(document)) {
      return
    }

    this.pendingDocumentUpdates.set(document.uri.toString(), document)
    this.schedulePendingUpdates()
  }

  private queueUriUpdate(uri: vscode.Uri): void {
    if (!this.isStarted || !isIndexableUri(uri)) {
      return
    }

    this.pendingUriUpdates.set(uri.toString(), uri)
    this.schedulePendingUpdates()
  }

  /** A stable function, so the index can cache completion candidates across requests. */
  private readonly resolveCssImport = (fromUri: string, specifier: string): string | undefined => {
    if (!specifier.startsWith('.')) {
      return undefined
    }

    const sourceUri = vscode.Uri.parse(fromUri)
    const relativeSpecifier = specifier.replace(/[?#].*$/, '')
    const path = posix.normalize(posix.join(posix.dirname(sourceUri.path), relativeSpecifier))

    return sourceUri.with({ path, query: '', fragment: '' }).toString()
  }

  private markLimited(reason: ProjectIndexLimitReason): void {
    this.isLimited = true
    this.limitReason ??= reason
  }

  private restart(): void {
    if (this.isDisposed || !this.isStarted) {
      return
    }

    this.scanCancellation?.cancel()
    this.scanCancellation?.dispose()
    this.scanCancellation = new vscode.CancellationTokenSource()
    this.indexedFileSizes.clear()
    this.indexedDocumentVersions.clear()
    this.indexedTotalBytes = 0
    this.index.clear()
    this.isLimited = false
    this.limitReason = undefined
    const generation = ++this.scanGeneration
    const token = this.scanCancellation.token

    this.showIndexingStatus(0)
    void this.indexWorkspace(token, generation).then(
      () => {
        if (!this.isCurrentScan(generation, token)) {
          return
        }

        if (this.isLimited) {
          this.showLimitedStatus()
        } else {
          this.statusBarItem.hide()
        }

        this.finishInitialScan()
      },
      () => {
        if (this.isCurrentScan(generation, token)) {
          this.showLimitedStatus(`${extensionDisplayName}: CSS index unavailable`)
          this.finishInitialScan()
        }
      },
    )
  }

  private restoreClosedDocument(document: vscode.TextDocument): void {
    this.templateCache.invalidateDocument(document.uri.toString())

    if (document.uri.scheme === 'untitled') {
      this.deleteIndexedDocument(document.uri.toString())
      return
    }

    this.queueUriUpdate(document.uri)
  }

  private schedulePendingUpdates(): void {
    if (this.pendingUpdateTimer === undefined) {
      this.pendingUpdateTimer = setTimeout(() => {
        void this.flushPendingUpdates()
      }, projectIndexDocumentUpdateDelayMilliseconds)
    }
  }

  private async handleRename(oldUri: vscode.Uri, newUri: vscode.Uri): Promise<void> {
    if (!this.isStarted) {
      return
    }

    try {
      const stat = await vscode.workspace.fs.stat(newUri)

      if ((stat.type & vscode.FileType.Directory) !== 0) {
        this.restart()
        return
      }
    } catch {
      this.restart()
      return
    }

    this.deleteUri(oldUri)
    this.queueUriUpdate(newUri)
  }

  private showIndexingStatus(indexedFiles: number, totalFiles?: number): void {
    const progress = totalFiles === undefined ? '' : ` ${indexedFiles}/${totalFiles}`

    this.statusBarItem.text = `$(sync~spin) ${extensionDisplayName}: indexing CSS${progress}`
    this.statusBarItem.show()
  }

  private showLimitedStatus(text = getProjectIndexLimitMessage(this.limitReason)): void {
    this.statusBarItem.text = `$(warning) ${text}`
    this.statusBarItem.show()
  }

  /**
   * Positions come from the index, so results never open documents, which would also make the
   * extension validate every file that a reference lives in.
   */
  private toLocations(
    entries: readonly IndexedCssCustomProperty[],
    token: vscode.CancellationToken,
  ): vscode.Location[] {
    const uris = new Map<string, vscode.Uri>()
    const locations: vscode.Location[] = []

    for (const entry of entries) {
      if (token.isCancellationRequested) {
        return []
      }

      let uri = uris.get(entry.uri)

      if (!uri) {
        uri = vscode.Uri.parse(entry.uri)
        uris.set(entry.uri, uri)
      }

      locations.push(
        new vscode.Location(
          uri,
          new vscode.Range(
            entry.startPosition.line,
            entry.startPosition.character,
            entry.endPosition.line,
            entry.endPosition.character,
          ),
        ),
      )
    }

    return locations
  }

  private async waitForInitialIndex(token: vscode.CancellationToken): Promise<boolean> {
    if (this.hasFinishedInitialScan) {
      return !token.isCancellationRequested
    }

    let cancellationSubscription: vscode.Disposable | undefined

    try {
      await Promise.race([
        this.whenReady,
        new Promise<void>((resolve) => {
          cancellationSubscription = token.onCancellationRequested(resolve)
        }),
      ])
    } finally {
      cancellationSubscription?.dispose()
    }

    return !token.isCancellationRequested
  }
}

// An explicit exclude pattern replaces the user's `files.exclude`, so merge it back in together
// with `search.exclude`, which commonly hides generated and vendored folders.
function getProjectIndexExcludePattern(): string {
  const userGlobs = ['files.exclude', 'search.exclude'].flatMap((section) =>
    Object.entries(vscode.workspace.getConfiguration().get<Record<string, unknown>>(section) ?? {})
      .filter(([, enabled]) => enabled === true)
      .map(([glob]) => glob),
  )
  const globs = [...new Set([...defaultExcludeGlobs, ...userGlobs])]

  return globs.length === 1 ? globs[0] : `{${globs.join(',')}}`
}

function getProjectIndexLimitMessage(reason: ProjectIndexLimitReason | undefined): string {
  if (reason === 'file-size') {
    return `${extensionDisplayName}: CSS index limited to ${projectIndexMaxFileBytes / 1024} KB per file`
  }

  if (reason === 'total-size') {
    return `${extensionDisplayName}: CSS index limited to ${projectIndexMaxTotalBytes / (1024 * 1024)} MB total`
  }

  return `${extensionDisplayName}: CSS index limited to ${projectIndexMaxFiles.toLocaleString()} files`
}

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]<>]/g, '\\$&')
}

function isCssDocument(document: vscode.TextDocument): boolean {
  return isCssFile(document.languageId, document.uri.path)
}

function isHostDocument(document: vscode.TextDocument): boolean {
  return hostLanguageIds.has(document.languageId)
}

function isIndexableDocument(document: vscode.TextDocument): boolean {
  return (
    (isCssDocument(document) || isHostDocument(document)) &&
    (document.uri.scheme === 'untitled' || isProjectUri(document.uri))
  )
}

/**
 * Project files and unsaved editors. Documents of other schemes, such as the `git:` side of a diff,
 * show another version of a file and would duplicate its definitions and references.
 */
function isProjectUri(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' || vscode.workspace.getWorkspaceFolder(uri) !== undefined
}

function isIndexableUri(uri: vscode.Uri): boolean {
  if (!isProjectUri(uri)) {
    return false
  }

  const relativePath = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/')
  return isProjectIndexablePath(relativePath) && !excludedProjectPathExpression.test(relativePath)
}

function toProjectIndexDocument(
  document: vscode.TextDocument,
  source = document.getText(),
): ProjectIndexDocument {
  return {
    languageId: document.languageId,
    relativePath: vscode.workspace.asRelativePath(document.uri, false),
    source,
    uri: document.uri.toString(),
  }
}

function toProjectIndexDocumentFromUri(uri: vscode.Uri, source: string): ProjectIndexDocument {
  return {
    languageId: getProjectFileLanguageId(uri.path) ?? 'javascript',
    relativePath: vscode.workspace.asRelativePath(uri, false),
    source,
    uri: uri.toString(),
  }
}
