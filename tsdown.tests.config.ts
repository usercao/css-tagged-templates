import { defineConfig } from 'tsdown'

export default defineConfig({
  deps: {
    neverBundle: ['@vscode/test-electron', 'vscode'],
  },
  entry: {
    runTests: 'test/integration/runTests.ts',
    'integration/suite': 'test/integration/suite.ts',
  },
  format: 'esm',
  outDir: '.vscode-test/compiled',
  platform: 'node',
  target: 'node24',
})
