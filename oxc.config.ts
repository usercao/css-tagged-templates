import { defineConfig } from 'oxc-kit'

const ignorePatterns = [
  '.yarn/**',
  '.tmp/**',
  '.vscode-test/**',
  'build/**',
  'dist/**',
  'node_modules/**',
  '**/*.tsbuildinfo',
  '**/*.vsix',
  'yarn.lock',
  'docs/**',
  'test/fixtures/**',
]

export default defineConfig({
  fmt: {
    semi: false,
    singleQuote: true,
    sortImports: true,
    sortPackageJson: {
      sortScripts: true,
    },
    ignorePatterns,
  },
  lint: {
    plugins: ['typescript', 'unicorn', 'oxc', 'import'],
    rules: {
      'import/no-duplicates': 'error',
    },
    ignorePatterns,
  },
})
