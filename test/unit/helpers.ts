import { createVirtualCssDocument, type VirtualCssDocument } from '../../src/css/virtualDocument'
import { findTemplate } from '../../src/template/locate'
import type { Template } from '../../src/template/types'

/** The virtual CSS document that the extension builds for a template. */
export function virtualCssFor(template: Template): VirtualCssDocument {
  return createVirtualCssDocument(template, 'test:virtual', 1)
}

/** The template whose static CSS contains the first occurrence of `needle`. */
export function templateAt(
  source: string,
  needle: string,
  languageId = 'typescriptreact',
): Template {
  const template = findTemplate(source, source.indexOf(needle), languageId)

  if (!template) {
    throw new Error(`Expected a template at ${needle}`)
  }

  return template
}
