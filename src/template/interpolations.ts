import type { OffsetRange } from './types'

export function isOffsetInRange(offset: number, range: OffsetRange) {
  return offset >= range.start && offset < range.end
}

export function maskInterpolations(templateBody: string, interpolations: readonly OffsetRange[]) {
  let maskedBody = ''
  let offset = 0

  for (const interpolation of interpolations) {
    maskedBody += templateBody.slice(offset, interpolation.start)
    maskedBody += templateBody
      .slice(interpolation.start, interpolation.end)
      .replace(/[^\r\n]/g, ' ')
    offset = interpolation.end
  }

  return maskedBody + templateBody.slice(offset)
}
