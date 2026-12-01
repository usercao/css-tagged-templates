# Changelog

All notable changes to this extension are documented in this file.

## 1.1.0 - 2026-12-01

### Features

- New `cssTaggedTemplates.languageFeatures.enabled` setting. Set it to `false` to keep only syntax
  highlighting: completion, hover, diagnostics, quick fixes, colors, folding, and the project CSS
  index are turned off and their runtimes are not loaded.

## 1.0.5 - 2026-11-30

### Fixes

- CSS property suggestions such as `flex` no longer disappear while typing a property name, which
  left only partial matches such as `box-flex`.

## 1.0.4 - 2026-11-30

### Performance

- CSS completion no longer lags while typing, most visibly in large files: VS Code now filters
  the suggestions locally instead of requesting all of them again on every keystroke, and
  property documentation is only loaded for the focused suggestion.

## 1.0.3 - 2026-11-30

### Fixes

- Keyframes names in `animation` values and property names in `transition` and `will-change`
  values are now highlighted, including in nested rules and values that span several lines.
- The generated TextMate grammars pass validation against their `$schema`.

## 1.0.2 - 2026-11-30

### Changes

- Cropped the extension icon so it no longer looks undersized in the Marketplace.

## 1.0.1 - 2026-11-30

### Performance

- Typing CSS inside a template no longer reparses the whole file, and only the edited template
  is revalidated; templates with many interpolations or colors are processed in linear time.
- The project CSS index reuses template analysis from the editor, skips unchanged documents,
  reads workspace files concurrently during the initial scan, and looks up custom properties
  by name.
- Go to Definition and Find References no longer open every result file, which also triggered
  diagnostics for each of them.
- Smaller, minified extension bundles (2.05 MB to 1.37 MB).

### Fixes

- Documents from read-only views, such as the `git:` side of a diff, no longer add duplicate
  definitions and references to the project index.
- Settings are re-read when a workspace folder is removed and added again.
- The language features recover from a failed load instead of staying off until restart.

### Documentation

- README: Marketplace badges from badgen.net, and libraries and settings listed without
  wrapping tables.

## 1.0.0 - 2026-11-30

- First stable release; removed the Preview flag.
- Simplified README; technical details moved to `docs/DEVELOPMENT.md`.

## 0.1.1 - 2026-11-30

- README: Marketplace badges and installation instructions.

## 0.1.0 - 2026-11-30

Initial release.

### Libraries

- styled-components: `styled` (default or named import), `css`, `keyframes`, and
  `createGlobalStyle`, parsed with the SCSS dialect that stylis accepts (`//` comments, nesting).
- yak: `styled`, `css`, `keyframes`, and `globalStyle` from `@yak/react` and `@yak/solid`.
- Templates are recognized only when the tag is imported from an enabled library; local
  variables that shadow the import are ignored.

### Editing features inside templates

- CSS syntax highlighting, including interpolations and keyframe steps.
- Completion for properties, values, pseudo-classes and pseudo-elements, type selectors, and
  at-rules, limited to what is valid at the cursor (nested rules, global styles, keyframes,
  descriptor blocks such as `@font-face`). No completion inside comments or strings.
- Hover documentation for properties, keyword values, functions, and pseudo selectors.
- Diagnostics with quick fixes, including misspelled properties inside keyframes. Interpolations
  are replaced with context-aware placeholders, so `${mixin}`, `${prop}: value`, `${value}%`,
  interpolated selectors, and interpolated at-rule conditions do not produce false errors.
  Value-only `css` fragments such as `` css`1px solid red` `` are validated as values.
- Color decorators and the color picker.
- Folding for rules, at-rules, and multiline comments.
- Templates stay usable while the surrounding code temporarily fails to parse during editing.

### Project CSS custom properties

- Completion inside `var(…)`, Go to Definition, Find References, and hover for custom
  properties defined in workspace CSS files and templates. Definitions in the current file rank
  first, then CSS reachable through imports, then the rest of the workspace.
- The index respects `files.exclude` and `search.exclude`, and is limited to 2,000 files,
  512 KB per file, and 16 MB in total.

### Settings

- `cssTaggedTemplates.validate`, `cssTaggedTemplates.libraries`, and
  `cssTaggedTemplates.projectIndex.enabled`.

### Compatibility

- Shows a one-time warning when vscode-styled-components is also enabled, since both
  extensions add highlighting and completions to the same templates.
