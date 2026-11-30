# Development

## Requirements

- Node.js 24.22.0 or later
- Yarn 4, enabled through Corepack (`corepack enable`)
- VS Code with the [Oxc extension](https://marketplace.visualstudio.com/items?itemName=oxc.oxc-vscode)
  (recommended by the workspace) for formatting and linting in the editor

## Setup

```sh
yarn install
```

## Run the extension

Press F5 and choose **Run CSS Tagged Templates**. This builds the extension and opens the sample
workspace in `test/fixtures/workspace` with it loaded.

## Commands

| Command                 | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `yarn build`            | Generate the TextMate grammars and bundle the extension into `dist/`.       |
| `yarn check`            | Type check the whole project.                                               |
| `yarn lint`             | Lint with Oxlint. `yarn lint:fix` applies safe fixes.                       |
| `yarn format`           | Format with Oxfmt. `yarn format:check` only reports unformatted files.      |
| `yarn test`             | Check that the generated grammars are up to date, then run the unit tests. |
| `yarn test:integration` | Build the extension and run the integration tests in a VS Code instance.    |
| `yarn verify`           | Type check, unit tests, integration tests, and package, in that order.      |
| `yarn package`          | Write the VSIX to `build/css-tagged-templates-<version>.vsix`.              |
| `yarn release`          | Publish to the Visual Studio Marketplace.                                   |

Oxfmt and Oxlint are configured together in `oxc.config.ts` through
[oxc-kit](https://github.com/usercao/oxc-kit).

## Tests

- **Unit tests** (`test/unit`) run with Vitest and cover everything that does not need the VS Code
  API. The grammar tests tokenize with the built-in grammars of VS Code; if VS Code is not
  installed, the pinned version in `test/vscodeVersion.ts` is downloaded into `.vscode-test/`.
- **Integration tests** (`test/integration`) start that VS Code version with the extension and
  the workspace in `test/fixtures/workspace`, and drive it through the VS Code API. They open a
  window; on Linux without a display, run them under `xvfb-run -a`.

## Project structure

| Path                   | Contents                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `src/activation.ts`    | Entry point. Registers providers and loads the language runtime and project index on first use.    |
| `src/template/`        | Finds tagged templates with `@babel/parser`, resolving imports and local shadowing, and caches them. |
| `src/libraries/`       | Library profiles: modules, exported tags, and CSS dialect.                                         |
| `src/css/`             | Builds the virtual CSS document for a template and maps CSS language service results back. No VS Code API. |
| `src/features/`        | VS Code providers for completion, hover, diagnostics, quick fixes, colors, and folding.            |
| `src/projectIndex/`    | Workspace index of CSS custom properties for completion, definition, references, and hover.       |
| `src/grammar/`         | Source of the TextMate injection grammars; `yarn build` writes them to `syntaxes/`.                |
| `scripts/`             | Grammar generation and VSIX packaging.                                                             |

### How a template is processed

1. `src/template/locate.ts` parses the file and keeps templates whose tag is imported from an
   enabled library. Interpolations are masked with spaces, so every offset stays unchanged.
2. `src/css/virtualDocument.ts` wraps the template body to match its kind: declarations in a
   rule, keyframes in `@keyframes`, global styles as a stylesheet. `src/css/placeholders.ts`
   fills each interpolation with a same-length placeholder that fits its position.
3. The CSS language service (the CSS or SCSS dialect) runs on that virtual document, and results
   are mapped back by subtracting the wrapper length. Results that touch an interpolation are
   dropped.

styled-components templates are parsed as SCSS, matching stylis, so `//` comments and nesting are
valid.

### Project index

The CSS custom property index respects `files.exclude` and `search.exclude`, and stops at 2,000
files, 512 KB per file, or 16 MB in total; the status bar shows when a limit is reached.

### Technical limitations

- JavaScript escapes inside a template, such as `\x63olor`, are not decoded before the CSS is
  checked.
- A file that has never parsed successfully since it was opened has no CSS features until it
  does. Files that parsed once stay usable while being edited.
- When vscode-styled-components is also enabled, the extension shows a one-time warning about
  duplicate suggestions.

## Release

1. Update `version` in `package.json` and the matching section in `CHANGELOG.md`.
2. Run `yarn verify`.
3. Sign in once with `yarn vsce login usercao`, then run `yarn release`.
