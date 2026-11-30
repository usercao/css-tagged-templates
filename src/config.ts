import * as vscode from 'vscode'

import {
  configurationSection,
  librariesSetting,
  projectIndexEnabledSetting,
  validateSetting,
} from './constants'
import {
  getTemplateLibraryProfiles,
  templateLibraryIds,
  type TemplateLibraryProfile,
} from './libraries/profiles'

interface FolderConfiguration {
  libraries: readonly TemplateLibraryProfile[]
  validate: boolean
}

// Settings are `resource`-scoped, so their values only differ between workspace folders.
const folderConfigurations = new Map<string, FolderConfiguration>()
let projectIndexEnabled: boolean | undefined

export function getTemplateLibraries(resource: vscode.Uri): readonly TemplateLibraryProfile[] {
  return getFolderConfiguration(resource).libraries
}

export function isCssValidationEnabled(resource: vscode.Uri): boolean {
  return getFolderConfiguration(resource).validate
}

/** The project index covers the whole workspace, so this is a window-level setting. */
export function isProjectIndexEnabled(): boolean {
  projectIndexEnabled ??= vscode.workspace
    .getConfiguration(configurationSection)
    .get<boolean>(projectIndexEnabledSetting, true)

  return projectIndexEnabled
}

export function clearConfigurationCache(): void {
  folderConfigurations.clear()
  projectIndexEnabled = undefined
}

function getFolderConfiguration(resource: vscode.Uri): FolderConfiguration {
  const folderKey = vscode.workspace.getWorkspaceFolder(resource)?.uri.toString() ?? ''
  const cached = folderConfigurations.get(folderKey)

  if (cached) {
    return cached
  }

  const configuration = vscode.workspace.getConfiguration(configurationSection, resource)
  const folderConfiguration = {
    libraries: getTemplateLibraryProfiles(
      configuration.get<readonly string[]>(librariesSetting, templateLibraryIds),
    ),
    validate: configuration.get<boolean>(validateSetting, true),
  }

  folderConfigurations.set(folderKey, folderConfiguration)
  return folderConfiguration
}
