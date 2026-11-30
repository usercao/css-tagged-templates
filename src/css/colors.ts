import colorNames from 'color-name'
import type {
  Color as CssColor,
  ColorInformation as CssColorInformation,
  ColorPresentation as CssColorPresentation,
  LanguageService,
  TextEdit as CssTextEdit,
} from 'vscode-css-languageservice'

import type { OffsetRange, Template } from '../template/types'
import { scanCss } from './scanner'
import { getStylesheet } from './service'
import {
  mapTemplateRangeToVirtualCssRange,
  mapVirtualCssRangeToTemplateOffsets,
  type VirtualCssDocument,
  hasOverlappingEdits,
} from './virtualDocument'

export interface MappedCssColor {
  color: CssColor
  range: OffsetRange
}

interface MappedCssColorTextEdit {
  newText: string
  range: OffsetRange
}

export interface MappedCssColorPresentation {
  additionalTextEdits?: readonly MappedCssColorTextEdit[]
  label: string
  textEdit: MappedCssColorTextEdit
}

// Like diagnostics: colors are found once per shared virtual document and mapped per template, so
// document colors and color presentations share one lookup.
const virtualColors = new WeakMap<VirtualCssDocument['document'], CssColorInformation[]>()
const mappedColors = new WeakMap<VirtualCssDocument, MappedCssColor[]>()

export function getMappedCssColors(
  cssLanguageService: LanguageService,
  virtualCss: VirtualCssDocument,
): MappedCssColor[] {
  let colors = mappedColors.get(virtualCss)

  if (!colors) {
    const { document } = virtualCss
    let colorInformation = virtualColors.get(document)

    if (!colorInformation) {
      colorInformation = cssLanguageService.findDocumentColors(
        document,
        getStylesheet(cssLanguageService, document),
      )
      virtualColors.set(document, colorInformation)
    }

    colors = colorInformation.flatMap((information) =>
      mapVirtualCssColorInformation(information, virtualCss),
    )
    mappedColors.set(virtualCss, colors)
  }

  return colors
}

export function getMappedCssColorPresentations(
  cssLanguageService: LanguageService,
  color: CssColor,
  range: OffsetRange,
  virtualCss: VirtualCssDocument,
): MappedCssColorPresentation[] {
  if (!isCssColorRange(range, virtualCss.template)) {
    return []
  }

  const virtualRange = mapTemplateRangeToVirtualCssRange(range, virtualCss)

  if (!virtualRange) {
    return []
  }

  const stylesheet = getStylesheet(cssLanguageService, virtualCss.document)

  const presentations = cssLanguageService
    .getColorPresentations(virtualCss.document, stylesheet, color, virtualRange)
    .flatMap((presentation) => mapVirtualCssColorPresentation(presentation, virtualCss))
  const namedColorPresentation = getNamedColorPresentation(color, virtualRange, virtualCss)

  return namedColorPresentation ? [...presentations, namedColorPresentation] : presentations
}

function mapVirtualCssColorInformation(
  colorInformation: CssColorInformation,
  virtualCss: VirtualCssDocument,
): MappedCssColor[] {
  const range = mapVirtualCssColorRangeToTemplateOffsets(colorInformation.range, virtualCss)

  if (!range) {
    return []
  }

  return [{ color: getNamedColor(virtualCss.template, range) ?? colorInformation.color, range }]
}

// The CSS language service still ships pre-CSS Color 4 values for a few names (for example
// `mediumpurple`), so named colors take their values from `color-name` instead.
function getNamedColor(template: Template, range: OffsetRange): CssColor | undefined {
  const name = template.maskedBody
    .slice(range.start - template.bodyStart, range.end - template.bodyStart)
    .toLowerCase()

  if (!Object.hasOwn(colorNames, name)) {
    return undefined
  }

  const [red, green, blue] = colorNames[name as keyof typeof colorNames]

  return { alpha: 1, blue: blue / 255, green: green / 255, red: red / 255 }
}

export function mapVirtualCssColorPresentation(
  presentation: CssColorPresentation,
  virtualCss: VirtualCssDocument,
): MappedCssColorPresentation[] {
  if (!presentation.textEdit) {
    return []
  }

  const textEdit = mapVirtualCssColorTextEdit(presentation.textEdit, virtualCss)
  const additionalTextEdits = (presentation.additionalTextEdits ?? []).flatMap((edit) => {
    const mappedEdit = mapVirtualCssColorTextEdit(edit, virtualCss)

    return mappedEdit ? [mappedEdit] : []
  })

  if (
    !textEdit ||
    additionalTextEdits.length !== (presentation.additionalTextEdits?.length ?? 0) ||
    hasOverlappingEdits([textEdit, ...additionalTextEdits])
  ) {
    return []
  }

  return [
    {
      ...(additionalTextEdits.length > 0 ? { additionalTextEdits } : {}),
      label: presentation.label,
      textEdit,
    },
  ]
}

function mapVirtualCssColorTextEdit(
  edit: CssTextEdit,
  virtualCss: VirtualCssDocument,
): MappedCssColorTextEdit | undefined {
  const range = mapVirtualCssColorRangeToTemplateOffsets(edit.range, virtualCss)

  return range ? { newText: edit.newText, range } : undefined
}

function mapVirtualCssColorRangeToTemplateOffsets(
  range: CssColorInformation['range'],
  virtualCss: VirtualCssDocument,
): OffsetRange | undefined {
  const sourceRange = mapVirtualCssRangeToTemplateOffsets(range, virtualCss)

  return sourceRange && isCssColorRange(sourceRange, virtualCss.template) ? sourceRange : undefined
}

function getNamedColorPresentation(
  color: CssColor,
  virtualRange: CssColorInformation['range'],
  virtualCss: VirtualCssDocument,
): MappedCssColorPresentation | undefined {
  if (color.alpha !== 1) {
    return undefined
  }

  const name = findColorName(color)
  const range = mapVirtualCssColorRangeToTemplateOffsets(virtualRange, virtualCss)

  return name && range
    ? {
        label: name,
        textEdit: { newText: name, range },
      }
    : undefined
}

let colorNamesByRgb: ReadonlyMap<number, string> | undefined

function findColorName(color: CssColor) {
  const red = toExactColorByte(color.red)
  const green = toExactColorByte(color.green)
  const blue = toExactColorByte(color.blue)

  if (red === undefined || green === undefined || blue === undefined) {
    return undefined
  }

  colorNamesByRgb ??= createColorNamesByRgb()

  return colorNamesByRgb.get(toRgbKey(red, green, blue))
}

function createColorNamesByRgb(): ReadonlyMap<number, string> {
  const names = new Map<number, string>()

  for (const [name, [red, green, blue]] of Object.entries(colorNames)) {
    const key = toRgbKey(red, green, blue)

    // Aliases such as `aqua` and `cyan` share a value; the first name wins.
    if (!names.has(key)) {
      names.set(key, name)
    }
  }

  return names
}

function toRgbKey(red: number, green: number, blue: number) {
  return (red << 16) | (green << 8) | blue
}

function toExactColorByte(channel: number) {
  const byte = channel * 255
  const roundedByte = Math.round(byte)

  return Math.abs(byte - roundedByte) < 0.000_001 ? roundedByte : undefined
}

function isCssColorRange(range: OffsetRange, template: Template) {
  const start = range.start - template.bodyStart
  const end = range.end - template.bodyStart

  if (start < 0 || end > template.maskedBody.length || end <= start) {
    return false
  }

  const ranges = getProtectedRanges(template)
  let low = 0
  let high = ranges.length

  // Protected ranges are sorted and disjoint: find the first one that ends after `start`.
  while (low < high) {
    const middle = (low + high) >>> 1

    if (ranges[middle].end <= start) {
      low = middle + 1
    } else {
      high = middle
    }
  }

  return low === ranges.length || ranges[low].start >= end
}

const protectedRangesByTemplate = new WeakMap<Template, readonly OffsetRange[]>()

function getProtectedRanges(template: Template): readonly OffsetRange[] {
  let ranges = protectedRangesByTemplate.get(template)

  if (!ranges) {
    ranges = scanCss(template.maskedBody, {
      lineComments: template.dialect === 'scss',
    }).protectedRanges
    protectedRangesByTemplate.set(template, ranges)
  }

  return ranges
}
