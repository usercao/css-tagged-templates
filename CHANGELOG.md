# Changelog

All notable changes to this extension are documented in this file.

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
