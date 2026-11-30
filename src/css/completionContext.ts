import type { Template } from '../template/types'
import { scanCss, walkCssStructure } from './scanner'

export interface SelectorCompletionContext {
  sourceStart: number
  text: string
}

/**
 * - `name`: an at-rule name is being typed.
 * - `prelude`: after an at-rule name, before its block or `;`.
 * - `rule`: inside the block of a grouping at-rule such as `@media`.
 * - `descriptor` / `descriptor-value`: a descriptor name or value inside `@font-face`, `@property`, etc.
 * - `blocked`: a position where no at-rule is allowed, such as inside keyframes.
 */
export type AtRuleCompletionContext =
  | {
      allowsTopLevelRules: boolean
      kind: 'name'
      nested: boolean
      sourceStart: number
      text: string
    }
  | {
      kind: 'blocked'
    }
  | {
      kind: 'prelude'
    }
  | {
      kind: 'rule'
    }
  | {
      atRuleName: string
      kind: 'descriptor'
      sourceStart: number
      text: string
    }
  | {
      kind: 'descriptor-value'
    }

/**
 * The CSS language service still completes inside an unclosed block comment and inside stylis `//`
 * line comments, which it does not know about.
 */
export function isInCssComment(template: Template, cursorInBody: number): boolean {
  return scanCss(template.maskedBody, {
    endOffset: cursorInBody,
    lineComments: template.dialect === 'scss',
  }).inComment
}

export function getSelectorCompletionContext(
  source: string,
  cursorOffset: number,
  template: Template,
): SelectorCompletionContext | undefined {
  const cursorInBody = cursorOffset - template.bodyStart
  const lexicalState = getCssLexicalState(template, cursorInBody)

  if (
    template.kind === 'keyframes' ||
    lexicalState.inComment ||
    lexicalState.quote ||
    lexicalState.blocks.some((block) => block.kind === 'descriptor' || block.kind === 'keyframes')
  ) {
    return undefined
  }

  const lineStart = source.lastIndexOf('\n', cursorOffset - 1) + 1
  let sourceStart = Math.max(lineStart, template.bodyStart)
  let text = source.slice(sourceStart, cursorOffset)
  const indentation = text.match(/^\s*/)?.[0].length ?? 0

  sourceStart += indentation
  text = text.slice(indentation)

  if (!text || /[;{}]/.test(text) || (!text.includes(':') && !/^[a-zA-Z][\w-]*$/.test(text))) {
    return undefined
  }

  return { sourceStart, text }
}

export function getAtRuleCompletionContext(
  _source: string,
  cursorOffset: number,
  template: Template,
): AtRuleCompletionContext | undefined {
  const cursorInBody = cursorOffset - template.bodyStart

  if (cursorInBody < 0 || cursorInBody > template.maskedBody.length) {
    return undefined
  }

  const lexicalState = getCssLexicalState(template, cursorInBody)

  if (lexicalState.inComment || lexicalState.quote || lexicalState.functions.includes('url')) {
    return undefined
  }

  const nameMatch = /^\s*(@[-a-zA-Z]*)$/.exec(lexicalState.statement)

  if (nameMatch) {
    if (
      template.kind === 'keyframes' ||
      lexicalState.blocks.some((block) => block.kind === 'descriptor' || block.kind === 'keyframes')
    ) {
      return { kind: 'blocked' }
    }

    return {
      allowsTopLevelRules: template.kind === 'stylesheet' && lexicalState.blocks.length === 0,
      kind: 'name',
      nested: lexicalState.blocks.length > 0,
      sourceStart: template.bodyStart + cursorInBody - nameMatch[1].length,
      text: nameMatch[1],
    }
  }

  if (lexicalState.statement.trimStart().startsWith('@')) {
    return { kind: 'prelude' }
  }

  const block = lexicalState.blocks.at(-1)

  if (block?.kind === 'descriptor') {
    if (template.kind !== 'stylesheet') {
      return { kind: 'blocked' }
    }

    const descriptorMatch = /^\s*([-_a-zA-Z][-_a-zA-Z0-9]*)?$/.exec(lexicalState.statement)

    if (!descriptorMatch || !block.atRuleName) {
      return { kind: 'descriptor-value' }
    }

    const text = descriptorMatch[1] ?? ''
    return {
      atRuleName: block.atRuleName,
      kind: 'descriptor',
      sourceStart: template.bodyStart + cursorInBody - text.length,
      text,
    }
  }

  return block?.kind === 'group' ? { kind: 'rule' } : undefined
}

function getCssLexicalState(template: Template, endOffset: number) {
  return walkCssStructure(template.maskedBody, {
    endOffset,
    lineComments: template.dialect === 'scss',
  })
}
