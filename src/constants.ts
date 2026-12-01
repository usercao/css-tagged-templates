export const extensionDisplayName = 'CSS Tagged Templates'
export const configurationSection = 'cssTaggedTemplates'
export const validateSetting = 'validate'
export const librariesSetting = 'libraries'
export const validateConfiguration = `${configurationSection}.${validateSetting}`
export const librariesConfiguration = `${configurationSection}.${librariesSetting}`
export const projectIndexEnabledSetting = 'projectIndex.enabled'
export const projectIndexEnabledConfiguration = `${configurationSection}.${projectIndexEnabledSetting}`
export const languageFeaturesEnabledSetting = 'languageFeatures.enabled'
export const languageFeaturesEnabledConfiguration = `${configurationSection}.${languageFeaturesEnabledSetting}`
export const diagnosticSource = 'css-tagged-templates'
export const virtualDocumentScheme = 'css-tagged-templates'
export const scopeSuffix = 'css-tagged-templates'
export const hostLanguageIds: ReadonlySet<string> = new Set([
  'javascript',
  'javascriptreact',
  'typescript',
  'typescriptreact',
])
