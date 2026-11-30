declare namespace JSX {
  interface Element {
    readonly __fixtureJsxElement?: never
  }

  interface IntrinsicElements {
    [elementName: string]: Record<string, unknown>
  }
}

declare module 'styled-components' {
  export type StyleInterpolation<Props> =
    | CssFragment
    | TemplateReference
    | boolean
    | null
    | number
    | string
    | undefined
    | ((props: Props) => StyleInterpolation<Props>)

  export interface CssFragment {
    readonly __fixtureCssFragment?: never
  }

  export interface TemplateReference {
    readonly __fixtureTemplateReference?: never
  }

  export interface StyledComponent<Props = Record<string, unknown>> extends TemplateReference {
    (props: Props & { children?: unknown }): JSX.Element | null
  }

  export interface CssTag {
    <Props = Record<string, unknown>>(
      strings: TemplateStringsArray,
      ...interpolations: StyleInterpolation<Props>[]
    ): CssFragment
  }

  export interface GlobalStyleTag {
    <Props = Record<string, unknown>>(
      strings: TemplateStringsArray,
      ...interpolations: StyleInterpolation<Props>[]
    ): StyledComponent<Props>
  }

  export interface StyledTag {
    <Props = Record<string, unknown>>(
      strings: TemplateStringsArray,
      ...interpolations: StyleInterpolation<Props>[]
    ): StyledComponent<Props>
    attrs<Attrs = Record<string, unknown>>(...attributes: unknown[]): StyledTag
  }

  export interface StyledFactory {
    <Component>(component: Component): StyledTag
    [elementName: string]: StyledTag
  }

  const styled: StyledFactory
  export default styled
  export { styled }
  export const css: CssTag
  export const createGlobalStyle: GlobalStyleTag
  export const keyframes: CssTag
}
