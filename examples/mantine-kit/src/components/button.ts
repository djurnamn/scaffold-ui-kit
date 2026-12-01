import { defineTemplate } from '@js-template-engine/types';
import {
  COLOR_TYPE,
  SIZE_TYPE,
  SIZES,
  variantFor,
  stylesApiProps,
  when,
} from '../template-helpers/kit';

const VARIANTS = ['filled', 'light', 'outline', 'subtle'] as const;

export default defineTemplate({
  type: 'component',
  name: 'Button',
  description:
    'A Mantine-style button: size, variant, color and radius props, a loading state, and left/right sections.',
  props: {
    size: { type: SIZE_TYPE, default: 'sm' },
    variant: {
      type: VARIANTS.map((variant) => `'${variant}'`).join(' | '),
      default: 'filled',
    },
    color: { type: COLOR_TYPE, default: 'blue' },
    radius: { type: SIZE_TYPE, default: 'sm' },
    loading: { type: 'boolean', default: false },
    disabled: { type: 'boolean', default: false },
    fullWidth: { type: 'boolean', default: false },
    type: {
      type: "'button' | 'submit' | 'reset'",
      default: 'button',
      description:
        'The native button type; `button` unless you need a form submit. Ignored when rendered as a link.',
    },
    component: {
      type: "'button' | 'a'",
      description:
        "The element to render (Mantine's polymorphic `component`): `a` takes `href` and an anchor ref.",
      documentedDefault: "'button'",
    },
    ...stylesApiProps(['root', 'inner', 'section', 'label', 'loader']),
  },
  children: [
    {
      type: 'element',
      tag: { $expression: "component ?? 'button'", default: 'button' },
      passthrough: true,
      attributes: {
        type: { $expression: "component === 'a' ? undefined : type" },
        class: [{ $expression: 'classNames?.root' }],
        disabled: {
          $expression: "component === 'a' ? undefined : disabled || loading",
        },
        'aria-disabled': {
          $expression:
            "component === 'a' && (disabled || loading) ? true : undefined",
        },
        // A loading button is disabled, so it takes no clicks, and busy, so
        // assistive technology announces why.
        'aria-busy': { $expression: 'loading || undefined' },
        'data-loading': { $expression: 'loading || undefined' },
        style: {
          '--button-color': {
            $expression: '`var(--mk-color-${color}-filled)`',
          },
          '--button-hover': {
            $expression: '`var(--mk-color-${color}-filled-hover)`',
          },
          '--button-light': { $expression: '`var(--mk-color-${color}-light)`' },
          '--button-radius': { $expression: '`var(--mk-radius-${radius})`' },
          '--button-height': {
            $expression: '`var(--mk-control-height-${size})`',
          },
          '--button-font-size': {
            $expression: '`var(--mk-font-size-${size})`',
          },
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: 'var(--button-height)',
          paddingInline: 'calc(var(--button-height) / 2.5)',
          fontSize: 'var(--button-font-size)',
          fontFamily: 'inherit',
          fontWeight: 600,
          borderRadius: 'var(--button-radius)',
          border: '1px solid transparent',
          cursor: 'pointer',
          background: 'var(--button-color)',
          color: 'var(--mk-color-white)',
          ':hover': { background: 'var(--button-hover)' },
          ':disabled': { cursor: 'not-allowed', opacity: 0.6 },
          $expression: 'styles?.root',
        },
      },
      variants: [
        variantFor('variant', VARIANTS, {
          light: {
            background: 'var(--button-light)',
            color: 'var(--button-color)',
          },
          outline: {
            background: 'transparent',
            borderColor: 'var(--button-color)',
            color: 'var(--button-color)',
          },
          subtle: {
            background: 'transparent',
            color: 'var(--button-color)',
          },
        }),
        variantFor('size', SIZES),
        {
          condition: 'fullWidth',
          modifier: 'full-width',
          style: { display: 'flex', width: '100%' },
        },
        { condition: 'loading', modifier: 'loading' },
      ],
      children: [
        when('loading', {
          type: 'element',
          tag: 'span',
          naming: { part: 'loader' },
          attributes: {
            class: [{ $expression: 'classNames?.loader' }],
            'aria-hidden': 'true',
            style: {
              position: 'absolute',
              width: '1em',
              height: '1em',
              border: '2px solid currentColor',
              borderRightColor: 'transparent',
              borderRadius: '50%',
              animation: 'mk-spin 0.7s linear infinite',
              $expression: 'styles?.loader',
            },
          },
        }),
        {
          type: 'element',
          tag: 'span',
          naming: { part: 'inner' },
          attributes: {
            class: [{ $expression: 'classNames?.inner' }],
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.5rem',
              $expression: 'styles?.inner',
            },
          },
          // `opacity: 0` hides the label while loading; `visibility: hidden` would also
          // take it out of the accessibility tree and leave the button with no name.
          variants: [
            { condition: 'loading', modifier: 'hidden', style: { opacity: 0 } },
          ],
          children: [
            when('leftSection', {
              type: 'element',
              tag: 'span',
              naming: { part: 'section', modifiers: ['left'] },
              attributes: {
                class: [{ $expression: 'classNames?.section' }],
                style: { $expression: 'styles?.section' },
                'data-position': 'left',
              },
              children: [{ type: 'slot', name: 'leftSection' }],
            }),
            {
              type: 'element',
              tag: 'span',
              naming: { part: 'label' },
              attributes: {
                class: [{ $expression: 'classNames?.label' }],
                style: { $expression: 'styles?.label' },
              },
              children: [{ type: 'slot' }],
            },
            when('rightSection', {
              type: 'element',
              tag: 'span',
              naming: { part: 'section', modifiers: ['right'] },
              attributes: {
                class: [{ $expression: 'classNames?.section' }],
                style: { $expression: 'styles?.section' },
                'data-position': 'right',
              },
              children: [{ type: 'slot', name: 'rightSection' }],
            }),
          ],
        },
      ],
    },
  ],
  style: '@keyframes mk-spin {\n  to { transform: rotate(360deg); }\n}',
});
