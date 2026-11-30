import { parse, type ParseResult, type ParserPlugin } from '@babel/parser'
import type { File } from '@babel/types'

export interface ParsedSource {
  file: ParseResult<File>
  /** The text that was parsed; it may extend the original source with a closing backtick. */
  source: string
}

export function parseSource(source: string, languageId: string): ParsedSource | undefined {
  const plugins = getParserPlugins(languageId)
  const result = tryParse(source, plugins)

  if ('file' in result) {
    return { file: result.file, source }
  }

  // A template still being typed at the end of the file has no closing backtick yet. Closing it
  // keeps every offset unchanged because the backtick is appended after the original text.
  if (result.reasonCode === 'UnterminatedTemplate') {
    const closedSource = `${source}\``
    const closedResult = tryParse(closedSource, plugins)

    return 'file' in closedResult ? { file: closedResult.file, source: closedSource } : undefined
  }

  return undefined
}

function tryParse(
  source: string,
  plugins: ParserPlugin[],
): { file: ParseResult<File> } | { reasonCode: string | undefined } {
  try {
    return { file: parse(source, { errorRecovery: true, plugins, sourceType: 'module' }) }
  } catch (error) {
    return { reasonCode: (error as { reasonCode?: string }).reasonCode }
  }
}

function getParserPlugins(languageId: string): ParserPlugin[] {
  switch (languageId) {
    case 'typescript':
      // `.ts` files must not enable JSX, otherwise `<T>value` assertions are parsed as elements.
      return ['typescript', 'decorators']
    case 'typescriptreact':
      return ['typescript', 'jsx', 'decorators']
    default:
      return ['jsx', 'decorators']
  }
}
