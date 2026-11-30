# CSS Tagged Templates

[![Visual Studio Marketplace version](https://img.shields.io/visual-studio-marketplace/v/usercao.css-tagged-templates)](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates)
[![Visual Studio Marketplace installs](https://img.shields.io/visual-studio-marketplace/i/usercao.css-tagged-templates)](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates)
[![CI](https://github.com/usercao/css-tagged-templates/actions/workflows/ci.yml/badge.svg)](https://github.com/usercao/css-tagged-templates/actions/workflows/ci.yml)

CSS language features for CSS-in-JS tagged templates in VS Code: syntax highlighting,
completion, hover, diagnostics with quick fixes, colors, folding, and navigation for CSS custom
properties across the project.

![CSS Tagged Templates in action](docs/images/preview.gif)

> [!WARNING]
> **Preview:** Features, configuration, and behavior may still change between releases.

## Installation

Install [CSS Tagged Templates](https://marketplace.visualstudio.com/items?itemName=usercao.css-tagged-templates)
from the Visual Studio Marketplace, or search for `usercao.css-tagged-templates` in the
Extensions view. From the command line:

```sh
code --install-extension usercao.css-tagged-templates
```

## Features

- **Highlighting** of the CSS inside recognized templates, including interpolations.
- **Completion** for properties, values, selectors, pseudo-classes, and at-rules, limited to what
  is valid at the cursor: nested rules, global styles, keyframes, and descriptor blocks such as
  `@font-face` each get their own suggestions.
- **Hover** documentation for properties, values, functions, and pseudo selectors.
- **Diagnostics and quick fixes** for CSS errors and misspelled properties. Interpolations are
  replaced with placeholders that match their position, so mixins, interpolated property names,
  values, selectors, and at-rule conditions do not cause false errors.
- **Color decorators** and the color picker.
- **Folding** for rules, at-rules, and comments.
- **Project CSS custom properties:** completion inside `var(…)`, Go to Definition, Find
  References, and hover, for properties defined in workspace CSS files and templates.

## Supported libraries

| Profile             | Modules                    | Tags                                                               |
| ------------------- | -------------------------- | ------------------------------------------------------------------ |
| `styled-components` | `styled-components`        | `styled` (default import), `css`, `keyframes`, `createGlobalStyle` |
| `yak`               | `@yak/react`, `@yak/solid` | `styled`, `css`, `keyframes`, `globalStyle`                        |

```tsx
import styled, { css } from 'styled-components'

const focusRing = css`
  outline: 2px solid var(--accent);
`

const Button = styled.button<{ $primary?: boolean }>`
  padding: 0.5rem 1rem;
  color: ${(props) => (props.$primary ? 'white' : 'inherit')};

  &:focus-visible {
    ${focusRing}
  }
`
```

Templates are recognized only when the tag is imported from an enabled module. styled-components
templates are parsed as SCSS, matching stylis, so `//` comments and nesting are valid.

## Settings

| Setting                                   | Default                        | Description                                                                              |
| ----------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------- |
| `cssTaggedTemplates.validate`             | `true`                         | Enable CSS diagnostics inside recognized templates.                                      |
| `cssTaggedTemplates.libraries`            | `["styled-components", "yak"]` | Library profiles recognized by the extension.                                            |
| `cssTaggedTemplates.projectIndex.enabled` | `true`                         | Index workspace CSS custom properties for completion, definition, references, and hover. |

The project index respects `files.exclude` and `search.exclude`, and stops at 2,000 files,
512 KB per file, or 16 MB in total; the status bar shows when a limit is reached.

## vscode-styled-components

[vscode-styled-components](https://marketplace.visualstudio.com/items?itemName=styled-components.vscode-styled-components)
adds highlighting and completions to the same templates, so suggestions appear twice when both
are enabled. This extension shows a one-time warning in that case; disable one of the two.

## Known limitations

- Only statically imported tags are recognized. Tags passed through other variables, re-exports,
  or `require` are not.
- JavaScript escapes inside a template, such as `\x63olor`, are not decoded before the CSS is
  checked.
- A file that has never parsed successfully since it was opened has no CSS features until it
  does. Files that parsed once stay usable while being edited.

## Development

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for setup, commands, tests, and the project
structure.

## License

[MIT](LICENSE)
