import { scopeSuffix } from '../constants.ts'
import { templateLibraryProfiles } from '../libraries/profiles.ts'
import type { TemplateTag } from '../template/types.ts'

type GrammarLanguage = 'javascript' | 'typescript'

interface InjectionGrammarOptions {
  injectionSelector: string
  language: GrammarLanguage
  scopeName: string
}

type TextMateGrammar = Record<string, unknown>

const templateBlockScope = `meta.embedded.block.css.${scopeSuffix}`

/** Grammars cannot follow imports, so they match every exported tag name of every library. */
function getStaticGrammarTags(): ReadonlyMap<string, TemplateTag> {
  const tags = new Map<string, TemplateTag>()

  for (const profile of templateLibraryProfiles) {
    for (const [tagName, tag] of Object.entries(profile.exports)) {
      addTag(tags, tagName, tag)
    }
  }

  return tags
}

export function createInjectionGrammar(options: InjectionGrammarOptions): TextMateGrammar {
  const tags = getStaticGrammarTags()
  const styledTagNames = getTagNames(tags, 'styled')
  const namedTagNames = getTagNames(tags, 'css', 'globalStyle')
  const keyframesTagNames = getTagNames(tags, 'keyframes')
  const interpolationKey = getInterpolationKey(options.language)
  const typeArgument = createTypeArgumentPattern()

  return {
    $schema: 'https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json',
    scopeName: options.scopeName,
    injectionSelector: options.injectionSelector,
    patterns: [
      createTemplatePattern(styledTagNames, interpolationKey, {
        suffix: `(?:\\s*\\.\\s*[_$[:alpha:]][_$[:alnum:]]*${typeArgument}|\\s*\\[\\s*['"][^'"\`\\n]+['"]\\s*\\]${typeArgument}|\\s*\\([^\`\\n]*\\)${typeArgument})(?:\\s*\\.\\s*attrs${typeArgument}\\s*\\([^\`\\n]*\\))*\\s*(\`)`,
        primitiveTypeCaptureIndices: options.language === 'typescript' ? [2, 3, 4, 5] : [],
        templateBeginCaptureIndex: 6,
      }),
      createTemplatePattern(namedTagNames, interpolationKey, { suffix: '\\s*(`)' }),
      createTemplatePattern(keyframesTagNames, interpolationKey, {
        includeKeyframeStep: true,
        suffix: '\\s*(`)',
      }),
    ],
    repository: {
      'keyframe-step': {
        patterns: [
          createKeyframeStepPattern(
            '(from|to)',
            'entity.other.keyframe-offset.css',
            interpolationKey,
          ),
          createKeyframeStepPattern(
            '((?:\\d+(?:\\.\\d+)?%)(?:\\s*,\\s*\\d+(?:\\.\\d+)?%)*)',
            'entity.other.keyframe-offset.percentage.css',
            interpolationKey,
          ),
        ],
      },
      'root-selector': {
        begin:
          '(?m)^(?=\\s*(?:[^{}\\n]*)(?:::[-_a-zA-Z][-_a-zA-Z0-9]*|:[-_a-zA-Z][-_a-zA-Z0-9]*)(?:[^{}\\n]*)\\{)',
        end: '(?=\\{)',
        name: 'meta.selector.css',
        patterns: [{ include: 'source.css#selector-innards' }],
      },
      'root-incomplete-selector': {
        begin:
          '(?m)^(\\s*)(?=[a-zA-Z][-_a-zA-Z0-9]*(?::(?:active|any-link|checked|disabled|empty|enabled|first|(?:first|last|only)-(?:child|of-type)|focus|focus-visible|focus-within|fullscreen|host|hover|in-range|indeterminate|invalid|left|link|optional|out-of-range|read-only|read-write|required|right|root|scope|target|unresolved|valid|visited)(?![-_a-zA-Z0-9])|::?(?:after|before|first-letter|first-line|backdrop|content|grammar-error|marker|placeholder|selection|shadow|spelling-error)(?![-_a-zA-Z0-9])|:(?:dir|lang|not|has|matches|where|is|nth-(?:last-)?(?:child|of-type))\\()[^{};\\n]*$)',
        end: '$',
        name: 'meta.selector.css',
        patterns: [{ include: 'source.css#selector-innards' }],
      },
      [interpolationKey]: createInterpolationPattern(options.language),
      'root-declaration': {
        patterns: [
          createDeclarationPattern('--[-_a-zA-Z][-_a-zA-Z0-9]*', 'variable.css', interpolationKey),
          createDeclarationPattern(
            '[a-zA-Z-]+',
            'meta.property-name.css support.type.property-name.css',
            interpolationKey,
          ),
        ],
      },
    },
  }
}

const cssWideKeywords = 'initial|inherit|unset|revert(?:-layer)?'
const easingKeywords = 'linear|ease(?:-in(?:-out)?|-out)?|step-(?:start|end)'
const escapeExpression = '\\\\(?:[0-9a-fA-F]{1,6}|.)'
const identifierCharacter = `(?:[-\\w]|[^\\x00-\\x7F]|${escapeExpression})`
const identifierExpression = `-?(?:[a-zA-Z_]|[^\\x00-\\x7F]|${escapeExpression})${identifierCharacter}*`
const customPropertyExpression = `--${identifierCharacter}+`
// Identifiers that are whole tokens: not part of a dimension, `!important`, or a hex color, and
// not a function name.
const identifierBefore = '(?<![-\\w!.#$@%\\\\])'
const identifierAfter = '(?![-\\w(\\\\])'

/**
 * Declarations whose values name other things: identifiers that are not keywords of the property
 * get `identifierScope`, while the CSS grammar leaves them unscoped or scopes them by accident
 * (`background` as a deprecated system color).
 */
const identifierValueDeclarations = [
  {
    key: 'animation',
    properties: '(?:-[a-z]+-)?animation(?:-name)?',
    keywords: `none|auto|${easingKeywords}|infinite|normal|reverse|alternate(?:-reverse)?|forwards|backwards|both|running|paused`,
    identifierScope: 'variable.parameter.keyframe-list.css',
    // A `<dashed-ident>` is an `animation-timeline` value, not a keyframes name.
    customPropertyScope: undefined,
  },
  {
    key: 'transition',
    properties: '(?:-[a-z]+-)?transition(?:-property)?',
    keywords: `none|all|${easingKeywords}|normal|allow-discrete`,
    identifierScope: 'support.type.property-name.css',
    customPropertyScope: 'variable.css',
  },
  {
    key: 'will-change',
    properties: 'will-change',
    keywords: 'auto|scroll-position|contents',
    identifierScope: 'support.type.property-name.css',
    customPropertyScope: 'variable.css',
  },
] as const

/**
 * Takes over the declarations in `identifierValueDeclarations` inside templates. It is a separate
 * injection because nested rule lists are tokenized by the CSS grammar itself, where only
 * injections can add patterns.
 */
export function createValueInjectionGrammar(options: {
  language: GrammarLanguage
  scopeName: string
}): TextMateGrammar {
  const interpolationKey = getInterpolationKey(options.language)
  const cssInTemplate = `${templateBlockScope} source.css`
  const outsideValues = '- meta.property-value - meta.selector - comment'
  const repository: Record<string, TextMateGrammar> = {
    [interpolationKey]: createInterpolationPattern(options.language),
  }

  for (const declaration of identifierValueDeclarations) {
    repository[`${declaration.key}-declaration`] = {
      begin: `(?i)(?:^|(?<=[;{\`]))(\\s*)(${declaration.properties})(\\s*)(:)`,
      beginCaptures: {
        2: { name: 'meta.property-name.css support.type.property-name.css' },
        4: { name: 'punctuation.separator.key-value.css' },
      },
      // A line that does not end with `,` or `:` ends the value even without `;`, like
      // declarations at the template root, so a missing `;` cannot swallow later lines.
      end: '(;)|(?=[})`])|(?<=[^\\s,:])\\s*$',
      endCaptures: {
        1: { name: 'punctuation.terminator.rule.css' },
      },
      contentName: 'meta.property-value.css',
      patterns: [
        { include: `#${interpolationKey}` },
        { include: 'source.css#comment-block' },
        {
          match: `(?i)${identifierBefore}(?:${cssWideKeywords}|${declaration.keywords})${identifierAfter}`,
          name: 'support.constant.property-value.css',
        },
        ...(declaration.customPropertyScope
          ? [
              {
                match: `${identifierBefore}${customPropertyExpression}${identifierAfter}`,
                name: declaration.customPropertyScope,
              },
            ]
          : []),
        {
          match: `${identifierBefore}(?!--)${identifierExpression}${identifierAfter}`,
          name: declaration.identifierScope,
        },
        { include: 'source.css#property-values' },
      ],
    }
  }

  return {
    $schema: 'https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json',
    scopeName: options.scopeName,
    // Selectors cannot tell which of nested scopes is innermost, so templates and expressions
    // inside interpolations are told apart up to one level of nesting: CSS directly in a
    // template, or CSS in a template inside an interpolation, but not code inside an
    // interpolation.
    injectionSelector: [
      `L:${cssInTemplate} - meta.embedded.line ${outsideValues}`,
      `L:meta.embedded.line ${cssInTemplate} - (meta.embedded.line ${templateBlockScope} meta.embedded.line) ${outsideValues}`,
    ].join(', '),
    patterns: identifierValueDeclarations.map(({ key }) => ({ include: `#${key}-declaration` })),
    repository,
  }
}

function getInterpolationKey(language: GrammarLanguage) {
  return `interpolation-${language === 'typescript' ? 'ts' : 'js'}`
}

function createInterpolationPattern(language: GrammarLanguage): TextMateGrammar {
  const extension = language === 'typescript' ? 'ts' : 'js'

  return {
    name: `meta.embedded.line.${extension}`,
    begin: '\\$\\{',
    beginCaptures: {
      0: { name: `punctuation.definition.template-expression.begin.${scopeSuffix}` },
    },
    end: '\\}',
    endCaptures: {
      0: { name: `punctuation.definition.template-expression.end.${scopeSuffix}` },
    },
    patterns: [{ include: `source.${extension}#expression` }],
  }
}

function addTag(tags: Map<string, TemplateTag>, tagName: string, tag: TemplateTag) {
  const existingTag = tags.get(tagName)

  if (existingTag && existingTag !== tag) {
    throw new Error(`Static grammar tag "${tagName}" has conflicting meanings.`)
  }

  tags.set(tagName, tag)
}

function getTagNames(tags: ReadonlyMap<string, TemplateTag>, ...requestedTags: TemplateTag[]) {
  return [...tags]
    .filter(([, tag]) => requestedTags.includes(tag))
    .map(([tagName]) => tagName)
    .sort((left, right) => right.length - left.length || left.localeCompare(right))
}

function createTypeArgumentPattern() {
  const primitiveTypes =
    'any|bigint|boolean|never|null|number|object|string|symbol|undefined|unknown|void'

  return `(?:\\s*<[^\`\\n]*?\\b(${primitiveTypes})\\b[^\`\\n]*>|\\s*<[^\`\\n]*>)?`
}

function createTemplatePattern(
  tagNames: readonly string[],
  interpolationKey: string,
  options: {
    includeKeyframeStep?: boolean
    primitiveTypeCaptureIndices?: readonly number[]
    suffix: string
    templateBeginCaptureIndex?: number
  },
): TextMateGrammar {
  const tagExpression = createTagExpression(tagNames)
  const patterns: TextMateGrammar[] = [{ include: `#${interpolationKey}` }]
  const beginCaptures: TextMateGrammar = {
    1: { name: `entity.name.function.tagged-template.${scopeSuffix}` },
    [options.templateBeginCaptureIndex ?? 2]: {
      name: `punctuation.definition.string.template.begin.${scopeSuffix}`,
    },
  }

  for (const captureIndex of options.primitiveTypeCaptureIndices ?? []) {
    beginCaptures[captureIndex] = { name: 'support.type.primitive.ts' }
  }

  if (options.includeKeyframeStep) {
    patterns.push({ include: '#keyframe-step' })
  }

  patterns.push(
    { include: '#root-selector' },
    { include: '#root-incomplete-selector' },
    { include: '#root-declaration' },
    { include: 'source.css' },
  )

  return {
    name: templateBlockScope,
    contentName: 'source.css',
    begin: `(?<![_$[:alnum:].])(?:(?:[_$[:alpha:]][_$[:alnum:]]*)\\s*\\.\\s*)?(${tagExpression})${options.suffix}`,
    beginCaptures,
    end: '`',
    endCaptures: {
      0: { name: `punctuation.definition.string.template.end.${scopeSuffix}` },
    },
    patterns,
  }
}

function createTagExpression(tagNames: readonly string[]) {
  if (tagNames.length === 0) {
    throw new Error('Static grammar must define at least one tag name.')
  }

  return tagNames.map(escapeRegex).join('|')
}

function escapeRegex(value: string) {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
}

function createKeyframeStepPattern(
  stepExpression: string,
  offsetScope: string,
  interpolationKey: string,
): TextMateGrammar {
  return {
    name: 'meta.keyframe-step.css',
    begin: `(?m)^(\\s*)${stepExpression}(\\s*)(\\{)`,
    beginCaptures: {
      2: {
        name: offsetScope,
      },
      4: { name: 'punctuation.section.property-list.begin.bracket.curly.css' },
    },
    end: '(\\})|(?=`)',
    endCaptures: {
      1: { name: 'punctuation.section.property-list.end.bracket.curly.css' },
    },
    patterns: [{ include: `#${interpolationKey}` }, { include: 'source.css#rule-list-innards' }],
  }
}

function createDeclarationPattern(
  propertyExpression: string,
  propertyName: string,
  interpolationKey: string,
): TextMateGrammar {
  return {
    name: `meta.property-list.${scopeSuffix}`,
    contentName: 'meta.property-value.css',
    begin: `(?m)^(\\s*)(${propertyExpression})(\\s*:\\s*)`,
    beginCaptures: {
      2: { name: propertyName },
      3: { name: 'punctuation.separator.key-value.css' },
    },
    end: '(;)|(?=\\n|`|\\})',
    endCaptures: {
      1: { name: 'punctuation.terminator.rule.css' },
    },
    patterns: [{ include: `#${interpolationKey}` }, { include: 'source.css#property-values' }],
  }
}
