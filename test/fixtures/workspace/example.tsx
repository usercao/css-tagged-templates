import styled, { createGlobalStyle, css, keyframes } from 'styled-components'

const accent = 'rebeccapurple'

export const Header = styled.header`
  display: grid;
  grid-template-columns: 1fr auto;
  color: ${accent};
`

export const Link = styled.a`
  a:hover {
    color: inherit;
  }

  a::before {
    content: '';
  }
`

export const responsiveRules = css`
  @media (width >= 48rem) {
    display: flex;
  }
`

export const fadeIn = keyframes`
  from { opacity: 0; }
  to { opacity: 1; }
`

export const ThemeVariables = createGlobalStyle`
  :root {
    --accent: ${accent};
  }
`

// Static component styles.
export const StaticButton = styled.button`
  background: #bf4f74;
  color: white;
  padding: 1em 2em;
  border-radius: 4px;
  transition: all 0.2s ease-in-out;

  &:hover {
    transform: translateY(-1px);
    box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  }
`

// Static mixins. The semicolon after the interpolation is intentional.
export const staticMixin = css`
  color: green;
  font-size: 1rem;
`

export const StaticMixinComponent = styled.div`
  background-color: yellow;
  ${staticMixin};
`

// Keyframes.
export const rotate = keyframes`
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
`

export const KeyframeComponent = styled.div`
  display: inline-block;
  animation: ${rotate} 2s linear infinite;
  padding: 2rem 1rem;
  font-size: 2rem;
`

// Component references.
export const ReferencedButton = styled.button`
  border: 1px solid currentcolor;
`

export const ComponentReferenceContainer = styled.div`
  & ${ReferencedButton} {
    color: red;
    margin: 0.5em;

    &:hover {
      color: darkred;
    }
  }
`

// .attrs on intrinsic and wrapped components.
type InputAttrsProps = {
  size?: string
}

export const AttrsInput = styled.input.attrs((props: InputAttrsProps) => ({
  type: 'text',
  size: props.size || '1em',
}))`
  color: palevioletred;
  font-size: 1em;
  border: 2px solid palevioletred;
  border-radius: 3px;
`

export type ReferencedButtonProps = {
  tabIndex?: number
}

export const WrappedAttrsButton = styled(ReferencedButton).attrs<Partial<ReferencedButtonProps>>(
  () => ({
    tabIndex: 0,
  }),
)`
  color: red;
`

// Styling a typed polymorphic component.
type HeadingElement = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'

type HtmlTagProps<T extends HeadingElement> = {
  children?: string
  id?: string
  tag: T
}

const HtmlTag = <T extends HeadingElement>({ tag: Tag, children, ...props }: HtmlTagProps<T>) => (
  <Tag {...props}>{children}</Tag>
)

export const TypeSafeTitle = styled(HtmlTag)`
  font-weight: bold;
`

export const TypeSafeTitleExample = <TypeSafeTitle tag="h1">Heading 1</TypeSafeTitle>

// Dynamic property values are kept as interpolation boundaries.
export const DynamicValueButton = styled.button<{ $primary: boolean }>`
  background: #bf4f74;
  color: ${(props) => (props.$primary ? 'white' : '#BF4F74')};
`

// Dynamic CSS properties use nested css templates.
export const DynamicCssButton = styled.button<{ $primary: boolean }>`
  background: #BF4F74;
  ${(props) =>
    props.$primary
      ? css`
          color: white;
          font-size: 1rem;
          padding: 1em 2em;
        `
      : css`
          color: #BF4F74;
          font-size: 2rem;
          padding: 2em 4em;
        `}
`

// Dynamic mixins.
const dynamicMixin = css<{ $primary: boolean }>`
  color: green;

  ${(props) =>
    props.$primary
      ? css`
          background: white;
        `
      : css`
          background: black;
        `}
`

export const DynamicMixinComponent = styled.div<{ $primary: boolean }>`
  background-color: yellow;
  ${dynamicMixin};
`

// Global styles.
export const GlobalReset = createGlobalStyle`
  body {
    margin: 0;
  }
`

// Nested class selectors.
export const NestedClassButton = styled.button`
  color: blue;

  .myGlobalClass {
    color: red;
  }
`

// Property values computed from props.
export const GeneratedColorButton = styled.button<{ $color: string }>`
  color: ${(props) => props.$color};
`

// css prop with static and dynamic values.
export const StaticCssPropExample = () => (
  <div
    css={css`
      background: papayawhip;
      color: red;
    `}
  />
)

export const DynamicCssPropExample = ({ color }: { color: string }) => (
  <div
    css={css`
      background: papayawhip;
      color: ${() => color};
    `}
  />
)

// Values calculated in JavaScript.
const radius = 5
export const CIRCUMFERENCE = 2 * Math.PI * radius

export const CalculatedValueCircle = styled.div`
  width: ${CIRCUMFERENCE}px;
  height: ${CIRCUMFERENCE}px;
  border-radius: 50%;
  border: 1px solid black;
`

// Increased specificity with a doubled ampersand.
export const SpecificityButton = styled(ReferencedButton)`
  && {
    color: red;
  }
`
