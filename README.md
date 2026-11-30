# CSS Tagged Templates

[![Visual Studio Marketplace version](https://img.shields.io/visual-studio-marketplace/v/usercao.css-tagged-templates)](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates)
[![Visual Studio Marketplace installs](https://img.shields.io/visual-studio-marketplace/i/usercao.css-tagged-templates)](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates)
[![CI](https://github.com/usercao/css-tagged-templates/actions/workflows/ci.yml/badge.svg)](https://github.com/usercao/css-tagged-templates/actions/workflows/ci.yml)

CSS language features for CSS-in-JS tagged templates in VS Code.

![CSS Tagged Templates in action](docs/images/preview.gif)

## Installation

Install from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates), or run:

```sh
code --install-extension usercao.css-tagged-templates
```

## Features

- Syntax highlighting, including interpolations
- Context-aware completion and hover documentation
- Diagnostics and quick fixes
- Color decorators and color picker
- Folding
- Completion, Go to Definition, Find References, and hover for project CSS custom properties

## Supported libraries

| Profile             | Modules                    | Tags                                                               |
| ------------------- | -------------------------- | ------------------------------------------------------------------ |
| `styled-components` | `styled-components`        | `styled` (default import), `css`, `keyframes`, `createGlobalStyle` |
| `yak`               | `@yak/react`, `@yak/solid` | `styled`, `css`, `keyframes`, `globalStyle`                        |

Templates are recognized only when the tag is imported from an enabled module.

## Settings

| Setting                                   | Default                        | Description                                   |
| ----------------------------------------- | ------------------------------ | --------------------------------------------- |
| `cssTaggedTemplates.validate`             | `true`                         | Enable CSS diagnostics.                       |
| `cssTaggedTemplates.libraries`            | `["styled-components", "yak"]` | Library profiles to recognize.                |
| `cssTaggedTemplates.projectIndex.enabled` | `true`                         | Index CSS custom properties in the workspace. |

## Known limitations

- Only statically imported tags are recognized; re-exports and `require` are not.
- Using it together with [vscode-styled-components](https://marketplace.visualstudio.com/items?itemName=styled-components.vscode-styled-components) shows duplicate suggestions; disable one of them.

## Development

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

[MIT](LICENSE)
