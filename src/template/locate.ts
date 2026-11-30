import type * as t from '@babel/types'

import {
  getTemplateLibraryProfile,
  getTemplateKind,
  getTemplateLibraryProfiles,
  mightImportTemplateLibrary,
  type TemplateLibraryProfile,
} from '../libraries/profiles'
import { isOffsetInRange, maskInterpolations } from './interpolations'
import { parseSource } from './parse'
import type { OffsetRange, Template, TemplateTag } from './types'

type TemplateBinding =
  | { kind: 'named'; profile: TemplateLibraryProfile; tag: TemplateTag }
  | { kind: 'namespace'; profile: TemplateLibraryProfile }

interface TagPath {
  hasCall: boolean
  properties: string[]
  root: string
}

const functionNodeTypes = new Set([
  'ArrowFunctionExpression',
  'ClassMethod',
  'ClassPrivateMethod',
  'FunctionDeclaration',
  'FunctionExpression',
  'ObjectMethod',
])
// Location data, comments, and type annotations: names inside types never shadow runtime values.
const skippedKeys = new Set([
  'comments',
  'end',
  'errors',
  'extra',
  'innerComments',
  'leadingComments',
  'loc',
  'range',
  'returnType',
  'start',
  'tokens',
  'trailingComments',
  'typeAnnotation',
  'typeArguments',
  'typeParameters',
])
const emptyNames: ReadonlySet<string> = new Set()

/**
 * Returns `undefined` only when the source cannot be parsed; a parsable file without recognized
 * templates yields an empty list.
 */
export function analyzeTemplates(
  source: string,
  languageId: string,
  templateLibraries: readonly TemplateLibraryProfile[] = getTemplateLibraryProfiles(),
): Template[] | undefined {
  if (!mightImportTemplateLibrary(source, templateLibraries)) {
    return []
  }

  const parsed = parseSource(source, languageId)

  if (!parsed) {
    return undefined
  }

  const bindings = collectTemplateBindings(parsed.file.program, templateLibraries)
  const templates: Template[] = []

  if (bindings.size === 0) {
    return templates
  }

  const bindingNames: ReadonlySet<string> = new Set(bindings.keys())
  const containsBacktick = createBacktickLookup(parsed.source)

  const visit = (node: t.Node, shadowed: ReadonlySet<string>) => {
    // Every tagged template contains a backtick, so subtrees without one are skipped. Shadowing
    // stays correct because scope declarations are read from the enclosing nodes.
    if (!containsBacktick(node)) {
      return
    }

    const scopeShadowed = extendShadowed(shadowed, getScopeDeclarations(node), bindingNames)

    if (node.type === 'TaggedTemplateExpression') {
      const identity = getTemplateIdentity(node.tag, bindings, scopeShadowed)
      const template =
        identity && createTemplate(parsed.source, node, identity.profile, identity.tag)

      if (template) {
        templates.push(template)
      }
    }

    forEachChild(node, (child) => visit(child, scopeShadowed))
  }

  visit(parsed.file.program, emptyNames)

  return templates
}

/** Picks the innermost template whose static CSS contains the cursor. */
export function findTemplateAt(
  templates: readonly Template[],
  cursorOffset: number,
): Template | undefined {
  let closestTemplate: Template | undefined

  for (const template of templates) {
    if (cursorOffset < template.bodyStart || cursorOffset > template.bodyEnd) {
      continue
    }

    const cursorInBody = cursorOffset - template.bodyStart

    if (template.interpolations.some((range) => isOffsetInRange(cursorInBody, range))) {
      continue
    }

    if (
      !closestTemplate ||
      template.bodyEnd - template.bodyStart < closestTemplate.bodyEnd - closestTemplate.bodyStart
    ) {
      closestTemplate = template
    }
  }

  return closestTemplate
}

function createBacktickLookup(source: string): (node: t.Node) => boolean {
  const backticks: number[] = []

  for (let index = source.indexOf('`'); index !== -1; index = source.indexOf('`', index + 1)) {
    backticks.push(index)
  }

  return (node) => {
    if (node.start == null || node.end == null) {
      return true
    }

    let low = 0
    let high = backticks.length

    while (low < high) {
      const middle = (low + high) >>> 1

      if (backticks[middle] < node.start) {
        low = middle + 1
      } else {
        high = middle
      }
    }

    return low < backticks.length && backticks[low] < node.end
  }
}

function createTemplate(
  source: string,
  node: t.TaggedTemplateExpression,
  profile: TemplateLibraryProfile,
  tag: TemplateTag,
): Template | undefined {
  const { quasi } = node

  if (quasi.start == null || quasi.end == null || source[quasi.end - 1] !== '`') {
    return undefined
  }

  const bodyStart = quasi.start + 1
  const bodyEnd = quasi.end - 1
  const interpolations: OffsetRange[] = []

  for (let index = 0; index < quasi.expressions.length; index += 1) {
    const before = quasi.quasis[index]
    const after = quasi.quasis[index + 1]

    if (before?.end == null || after?.start == null) {
      return undefined
    }

    // Quasis exclude the `${` and `}` delimiters, so the gap between them is the full interpolation.
    interpolations.push({ start: before.end - bodyStart, end: after.start - bodyStart })
  }

  return {
    bodyEnd,
    bodyStart,
    dialect: profile.dialect,
    interpolations,
    kind: getTemplateKind(tag),
    library: profile.id,
    maskedBody: maskInterpolations(source.slice(bodyStart, bodyEnd), interpolations),
    tag,
  }
}

function collectTemplateBindings(
  program: t.Program,
  templateLibraries: readonly TemplateLibraryProfile[],
) {
  const bindings = new Map<string, TemplateBinding>()
  const declarationCounts = new Map<string, number>()
  const countDeclaration = (name: string) =>
    declarationCounts.set(name, (declarationCounts.get(name) ?? 0) + 1)

  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') {
      for (const name of getStatementDeclarations(statement, true)) {
        countDeclaration(name)
      }
      continue
    }

    const profile = getTemplateLibraryProfile(statement.source.value, templateLibraries)
    const isTypeOnlyDeclaration =
      statement.importKind === 'type' || statement.importKind === 'typeof'

    for (const specifier of statement.specifiers) {
      const localName = specifier.local.name

      countDeclaration(localName)

      if (!profile || isTypeOnlyDeclaration) {
        continue
      }

      if (specifier.type === 'ImportDefaultSpecifier') {
        if (profile.defaultImport) {
          bindings.set(localName, {
            kind: 'named',
            profile,
            tag: profile.defaultImport,
          })
        }
      } else if (specifier.type === 'ImportNamespaceSpecifier') {
        bindings.set(localName, { kind: 'namespace', profile })
      } else if (specifier.importKind !== 'type' && specifier.importKind !== 'typeof') {
        const importedName =
          specifier.imported.type === 'Identifier'
            ? specifier.imported.name
            : specifier.imported.value
        const tag = profile.exports[importedName]

        if (tag) {
          bindings.set(localName, { kind: 'named', profile, tag })
        }
      }
    }
  }

  // A name declared more than once at module level is ambiguous and is never treated as a tag.
  for (const name of bindings.keys()) {
    if (declarationCounts.get(name) !== 1) {
      bindings.delete(name)
    }
  }

  return bindings
}

function getTemplateIdentity(
  expression: t.Expression,
  bindings: ReadonlyMap<string, TemplateBinding>,
  shadowed: ReadonlySet<string>,
): { profile: TemplateLibraryProfile; tag: TemplateTag } | undefined {
  const tagPath = getTagPath(expression)

  if (!tagPath || shadowed.has(tagPath.root)) {
    return undefined
  }

  const binding = bindings.get(tagPath.root)

  if (!binding) {
    return undefined
  }

  if (binding.kind === 'named') {
    const tag = getTemplateTagFromPath(binding.tag, tagPath.properties, tagPath.hasCall)

    return tag ? { profile: binding.profile, tag } : undefined
  }

  const [tagName, ...remainingProperties] = tagPath.properties
  const tag = tagName && binding.profile.exports[tagName]

  if (!tag) {
    return undefined
  }

  const resolvedTag = getTemplateTagFromPath(tag, remainingProperties, tagPath.hasCall)

  return resolvedTag ? { profile: binding.profile, tag: resolvedTag } : undefined
}

function getTemplateTagFromPath(
  tag: TemplateTag,
  properties: readonly string[],
  hasCall: boolean,
): TemplateTag | undefined {
  if (tag === 'styled') {
    return properties.length > 0 || hasCall ? 'styled' : undefined
  }

  return properties.length === 0 && !hasCall ? tag : undefined
}

function getTagPath(node: t.Node): TagPath | undefined {
  switch (node.type) {
    case 'Identifier':
      return { hasCall: false, properties: [], root: node.name }
    case 'MemberExpression': {
      const property = node.computed
        ? node.property.type === 'StringLiteral'
          ? node.property.value
          : undefined
        : node.property.type === 'Identifier'
          ? node.property.name
          : undefined
      const path = property === undefined ? undefined : getTagPath(node.object)

      path?.properties.push(property as string)
      return path
    }
    case 'CallExpression': {
      const path = getTagPath(node.callee)

      if (path) {
        path.hasCall = true
      }

      return path
    }
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSInstantiationExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'TSTypeAssertion':
      return getTagPath(node.expression)
    default:
      return undefined
  }
}

function extendShadowed(
  shadowed: ReadonlySet<string>,
  declarations: readonly string[],
  bindingNames: ReadonlySet<string>,
): ReadonlySet<string> {
  const relevant = declarations.filter((name) => bindingNames.has(name) && !shadowed.has(name))

  return relevant.length === 0 ? shadowed : new Set([...shadowed, ...relevant])
}

/** Names that a node introduces into the scope of its own subtree. */
function getScopeDeclarations(node: t.Node): string[] {
  if (functionNodeTypes.has(node.type)) {
    const fn = node as t.Function
    const names = fn.params.flatMap((param) => getPatternNames(param))

    if (fn.type === 'FunctionExpression' && fn.id) {
      names.push(fn.id.name)
    }

    if (fn.body.type === 'BlockStatement') {
      names.push(...getVarDeclarations(fn.body))
    }

    return names
  }

  switch (node.type) {
    case 'BlockStatement':
    case 'StaticBlock':
      return node.body.flatMap((statement) => getStatementDeclarations(statement, false))
    case 'SwitchStatement':
      return node.cases.flatMap((switchCase) =>
        switchCase.consequent.flatMap((statement) => getStatementDeclarations(statement, false)),
      )
    case 'CatchClause':
      return node.param ? getPatternNames(node.param) : []
    case 'ForStatement':
      return node.init?.type === 'VariableDeclaration' ? getDeclarationNames(node.init) : []
    case 'ForInStatement':
    case 'ForOfStatement':
      return node.left.type === 'VariableDeclaration' ? getDeclarationNames(node.left) : []
    case 'ClassExpression':
      return node.id ? [node.id.name] : []
    default:
      return []
  }
}

function getStatementDeclarations(statement: t.Statement, includeVar: boolean): string[] {
  const declaration =
    statement.type === 'ExportNamedDeclaration' || statement.type === 'ExportDefaultDeclaration'
      ? statement.declaration
      : statement

  if (!declaration) {
    return []
  }

  switch (declaration.type) {
    case 'VariableDeclaration':
      return includeVar || declaration.kind !== 'var' ? getDeclarationNames(declaration) : []
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
    case 'TSEnumDeclaration':
      return declaration.id ? [declaration.id.name] : []
    default:
      return []
  }
}

function getVarDeclarations(root: t.Node): string[] {
  const names: string[] = []
  const visit = (node: t.Node) => {
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      names.push(...getDeclarationNames(node))
    }

    forEachChild(node, (child) => {
      if (!functionNodeTypes.has(child.type)) {
        visit(child)
      }
    })
  }

  visit(root)
  return names
}

function getDeclarationNames(declaration: t.VariableDeclaration): string[] {
  return declaration.declarations.flatMap((declarator) => getPatternNames(declarator.id))
}

function getPatternNames(pattern: t.Node): string[] {
  switch (pattern.type) {
    case 'Identifier':
      return [pattern.name]
    case 'AssignmentPattern':
      return getPatternNames(pattern.left)
    case 'RestElement':
      return getPatternNames(pattern.argument)
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) => (element ? getPatternNames(element) : []))
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        property.type === 'RestElement'
          ? getPatternNames(property)
          : getPatternNames(property.value),
      )
    case 'TSParameterProperty':
      return getPatternNames(pattern.parameter)
    default:
      return []
  }
}

function forEachChild(node: t.Node, callback: (child: t.Node) => void) {
  for (const key in node) {
    if (skippedKeys.has(key)) {
      continue
    }

    const value = (node as unknown as Record<string, unknown>)[key]

    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          callback(item)
        }
      }
    } else if (isNode(value)) {
      callback(value)
    }
  }
}

function isNode(value: unknown): value is t.Node {
  return typeof value === 'object' && value !== null && typeof (value as t.Node).type === 'string'
}
