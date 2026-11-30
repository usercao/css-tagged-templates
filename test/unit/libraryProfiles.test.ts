import { describe, expect, it } from 'vitest'

import {
  getTemplateLibraryProfile,
  getTemplateLibraryProfiles,
  templateLibraryProfiles,
} from '../../src/libraries/profiles'

describe('template library profiles', () => {
  it('maps the yak framework packages to the yak profile', () => {
    const profiles = getTemplateLibraryProfiles(['yak'])

    for (const moduleSpecifier of ['@yak/react', '@yak/solid']) {
      expect(getTemplateLibraryProfile(moduleSpecifier, profiles)?.id).toBe('yak')
    }

    for (const moduleSpecifier of ['next-yak', 'yak']) {
      expect(getTemplateLibraryProfile(moduleSpecifier, profiles)).toBeUndefined()
    }
  })

  it('maps styled-components imports to shared template tags', () => {
    const profile = getTemplateLibraryProfile('styled-components', templateLibraryProfiles)

    expect(profile?.defaultImport).toBe('styled')
    expect(profile?.exports).toMatchObject({
      createGlobalStyle: 'globalStyle',
      css: 'css',
      keyframes: 'keyframes',
      styled: 'styled',
    })
  })

  it('filters unknown and duplicate profile ids', () => {
    expect(
      getTemplateLibraryProfiles(['unknown', 'yak', 'yak']).map((profile) => profile.id),
    ).toEqual(['yak'])
  })
})
