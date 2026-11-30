import { getLanguageService } from './service'
import type { VirtualCssDocument } from './virtualDocument'

export interface CssFoldingRange {
  end: number
  kind?: 'comment' | 'region'
  start: number
}

/**
 * Folding ranges for a template, as zero-based source line numbers. `toSourceLine` converts a
 * source offset to its line, so callers can use the line index their document already has.
 */
export function getCssFoldingRanges(
  virtualCss: VirtualCssDocument,
  toSourceLine: (offset: number) => number,
): CssFoldingRange[] {
  const { document, prefixLength, template } = virtualCss
  const bodyLength = template.maskedBody.length
  // Map through offsets: placeholders may cover line breaks, so virtual and source line numbers
  // can differ, while every line start outside an interpolation keeps its offset.
  const toTemplateLine = (virtualLine: number) => {
    const offsetInBody = document.offsetAt({ character: 0, line: virtualLine }) - prefixLength

    return offsetInBody < 0 || offsetInBody > bodyLength
      ? undefined
      : toSourceLine(template.bodyStart + offsetInBody)
  }

  return getLanguageService(template.dialect)
    .getFoldingRanges(document)
    .flatMap((range) => {
      // The wrapper's own range starts on the opening line, outside the body, and is skipped.
      const start = toTemplateLine(range.startLine)
      const end = toTemplateLine(range.endLine)

      return start === undefined || end === undefined || end <= start
        ? []
        : [
            {
              end,
              ...(range.kind === 'comment' || range.kind === 'region' ? { kind: range.kind } : {}),
              start,
            },
          ]
    })
}
