/**
 * What every template in the kit shares: the size and color scales, a variant per union prop,
 * the Styles API props and attributes, and a conditional shorthand.
 */
import type {
  PropVariant,
  TemplateNode,
  VariantStyling,
} from '@js-template-engine/types';

/** The size scale `size` and `radius` take, read from the theme's `--mk-*-{size}` tokens. */
export const SIZE_TYPE = "'xs' | 'sm' | 'md' | 'lg' | 'xl'";
/** The theme colors a `color` prop takes. */
export const COLOR_TYPE = "'blue' | 'red' | 'green' | 'grape'";
export const SIZES = ['xs', 'sm', 'md', 'lg', 'xl'] as const;

/**
 * A variant with one arm per value of a union prop. Each arm names the modifier of the same name
 * (`size: 'lg'` turns on the `lg` modifier) and carries that value's style, when it has one.
 */
export function variantFor(
  prop: string,
  values: readonly string[],
  styles: Record<string, NonNullable<VariantStyling['style']>> = {}
): PropVariant {
  return {
    prop,
    values: Object.fromEntries(
      values.map((value) => [
        value,
        styles[value] ? { style: styles[value] } : {},
      ])
    ),
  };
}

/** Expression styles that point component-scoped variables at theme color tokens. */
export function colorVariables(prefix: string) {
  return {
    [`--${prefix}-color`]: { $expression: '`var(--mk-color-${color}-filled)`' },
    [`--${prefix}-light`]: { $expression: '`var(--mk-color-${color}-light)`' },
  };
}

/**
 * Styles API props for a component with the given inner parts: `classNames` (a class per part)
 * and `styles` (a style object per part). The style object type is framework-neutral on purpose:
 * Svelte has no CSSProperties, and the engine serializes the object for Vue and Svelte.
 */
export function stylesApiProps(parts: readonly string[]) {
  const union = parts.map((part) => `'${part}'`).join(' | ');
  return {
    classNames: {
      type: `Partial<Record<${union}, string>>`,
      description: `A class per inner part (Styles API): ${parts.map((part) => '`' + part + '`').join(', ')}.`,
    },
    styles: {
      type: `Partial<Record<${union}, Record<string, string | number>>>`,
      description:
        'A style object per inner part (Styles API), camelCase or `--custom` keys.',
    },
  };
}

/**
 * The Styles API attributes for one part: its class and its style expression, merged with static styles.
 * The consumer's object is the base layer and per-property expressions follow it, so a top-level
 * `--custom` expression reads the consumer's value first: `styles.input['--input-radius']` wins.
 */
export function part(name: string, staticStyle: Record<string, unknown> = {}) {
  const style: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(staticStyle)) {
    const expression = (value as { $expression?: string } | null)?.$expression;
    style[key] =
      key.startsWith('--') && typeof expression === 'string'
        ? { $expression: `styles?.${name}?.['${key}'] ?? (${expression})` }
        : value;
  }
  return {
    class: [{ $expression: `classNames?.${name}` }],
    style: { ...style, $expression: `styles?.${name}` },
  };
}

/** A node rendered only while `condition` holds. */
export function when(condition: string, child: TemplateNode): TemplateNode {
  return {
    type: 'conditional',
    conditions: [{ statement: 'if', condition, children: [child] }],
  };
}
