import { getTemplateLibraryProfiles } from '../libraries/profiles'
import { isOffsetInRange, maskInterpolations } from './interpolations'
import { analyzeTemplates, findTemplateAt } from './locate'
import type { OffsetRange, Template, TemplateDocument } from './types'

interface CacheEntry {
  /** The templates match a successful parse of `source`, rather than one shifted past an error. */
  isParsed: boolean
  languageId: string
  profileKey: string
  source: string
  templates: readonly Template[]
  version: number
}

export class TemplateCache {
  private readonly entries = new Map<string, CacheEntry>()

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }

  findTemplate(
    document: TemplateDocument,
    cursorOffset: number,
    templateLibraries = getTemplateLibraryProfiles(),
  ): Template | undefined {
    if (cursorOffset < 0 || cursorOffset > document.source.length) {
      return undefined
    }

    return findTemplateAt(this.findTemplates(document, templateLibraries), cursorOffset)
  }

  findTemplates(
    document: TemplateDocument,
    templateLibraries = getTemplateLibraryProfiles(),
  ): readonly Template[] {
    const profileKey = templateLibraries.map((profile) => profile.id).join(',')
    const cached = this.entries.get(document.uri)

    if (
      cached &&
      cached.version === document.version &&
      cached.languageId === document.languageId &&
      cached.profileKey === profileKey &&
      cached.source === document.source
    ) {
      return cached.templates
    }

    const canReusePrevious =
      cached && cached.languageId === document.languageId && cached.profileKey === profileKey
    // Typing CSS only changes the static text of one template, which cannot change what a parse
    // would find, so the templates are moved along with the edit instead of reparsing. This is
    // only safe for text that a successful parse confirmed as template text.
    const shifted =
      canReusePrevious && cached.isParsed
        ? shiftTemplatesForStaticTextEdit(cached.source, cached.templates, document.source)
        : undefined
    const analyzed =
      shifted ?? analyzeTemplates(document.source, document.languageId, templateLibraries)
    // Incomplete code is the normal state while typing; keep the last known templates usable by
    // moving them along with the edit until the document parses again.
    const templates =
      analyzed ??
      (canReusePrevious
        ? shiftTemplates(
            getSourceEdit(cached.source, document.source),
            cached.templates,
            document.source,
          )
        : [])

    this.entries.set(document.uri, {
      isParsed: analyzed !== undefined,
      languageId: document.languageId,
      profileKey,
      source: document.source,
      templates,
      version: document.version,
    })

    return templates
  }

  invalidateDocument(uri: string): void {
    this.entries.delete(uri)
  }
}

interface SourceEdit {
  /** The edit touches a backtick, a backslash, or `${`, so template boundaries may move. */
  changesTemplateStructure: boolean
  delta: number
  nextEnd: number
  previousEnd: number
  start: number
}

/**
 * Templates shifted past an edit that lies entirely in the static text of one template, or
 * `undefined` when the edit could change what a parse finds.
 */
function shiftTemplatesForStaticTextEdit(
  previousSource: string,
  templates: readonly Template[],
  nextSource: string,
): readonly Template[] | undefined {
  if (previousSource === nextSource) {
    return templates
  }

  const edit = getSourceEdit(previousSource, nextSource)

  if (
    edit.changesTemplateStructure ||
    !templates.some(
      (template) => edit.start >= template.bodyStart && edit.previousEnd <= template.bodyEnd,
    )
  ) {
    return undefined
  }

  const shifted = shiftTemplates(edit, templates, nextSource)

  // A dropped template means the edit reached an interpolation, which may hold code or templates.
  return shifted.length === templates.length ? shifted : undefined
}

/** The difference between two texts as a single edit. */
function getSourceEdit(previousSource: string, nextSource: string): SourceEdit {
  const maxCommonLength = Math.min(previousSource.length, nextSource.length)
  let editStart = 0

  while (editStart < maxCommonLength && previousSource[editStart] === nextSource[editStart]) {
    editStart += 1
  }

  let suffixLength = 0

  while (
    suffixLength < maxCommonLength - editStart &&
    previousSource[previousSource.length - 1 - suffixLength] ===
      nextSource[nextSource.length - 1 - suffixLength]
  ) {
    suffixLength += 1
  }

  const previousEditEnd = previousSource.length - suffixLength
  const nextEditEnd = nextSource.length - suffixLength

  return {
    changesTemplateStructure:
      /[`\\]/.test(previousSource.slice(editStart, previousEditEnd)) ||
      /[`\\]/.test(nextSource.slice(editStart, nextEditEnd)) ||
      previousSource.slice(Math.max(editStart - 1, 0), previousEditEnd + 1).includes('${') ||
      nextSource.slice(Math.max(editStart - 1, 0), nextEditEnd + 1).includes('${'),
    delta: nextSource.length - previousSource.length,
    nextEnd: nextEditEnd,
    previousEnd: previousEditEnd,
    start: editStart,
  }
}

/**
 * Maps templates onto the text after `edit`. Templates touched in a way that could change their
 * structure are dropped.
 */
function shiftTemplates(edit: SourceEdit, templates: readonly Template[], nextSource: string) {
  const { changesTemplateStructure, delta, previousEnd: previousEditEnd, start: editStart } = edit

  return templates.flatMap((template): Template[] => {
    const openingBacktick = template.bodyStart - 1
    const closingBacktick = template.bodyEnd

    if (previousEditEnd <= openingBacktick) {
      return [
        {
          ...template,
          bodyEnd: template.bodyEnd + delta,
          bodyStart: template.bodyStart + delta,
        },
      ]
    }

    if (editStart > closingBacktick) {
      return [template]
    }

    if (
      changesTemplateStructure ||
      editStart < template.bodyStart ||
      previousEditEnd > template.bodyEnd
    ) {
      return []
    }

    const editStartInBody = editStart - template.bodyStart
    const editEndInBody = previousEditEnd - template.bodyStart

    if (
      template.interpolations.some(
        (range) =>
          (editStartInBody < range.end && editEndInBody > range.start) ||
          isOffsetInRange(editStartInBody, range),
      )
    ) {
      return []
    }

    const interpolations: OffsetRange[] = template.interpolations.map((range) =>
      range.start >= editEndInBody ? { end: range.end + delta, start: range.start + delta } : range,
    )
    const bodyEnd = template.bodyEnd + delta

    return [
      {
        ...template,
        bodyEnd,
        interpolations,
        maskedBody: maskInterpolations(
          nextSource.slice(template.bodyStart, bodyEnd),
          interpolations,
        ),
      },
    ]
  })
}

/** One cache per extension host, shared by the language runtime and the project index. */
export const sharedTemplateCache = new TemplateCache()
