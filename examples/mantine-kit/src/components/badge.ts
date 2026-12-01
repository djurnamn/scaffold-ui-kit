import { defineTemplate } from '@js-template-engine/types';
import {
  COLOR_TYPE,
  SIZE_TYPE,
  SIZES,
  colorVariables,
  variantFor,
  when,
} from '../template-helpers/kit';

export default defineTemplate({
  type: 'component',
  name: 'Badge',
  description:
    'A small status label with size, color, variant and radius props.',
  props: {
    size: { type: SIZE_TYPE, default: 'md' },
    color: { type: COLOR_TYPE, default: 'blue' },
    variant: {
      type: "'filled' | 'light' | 'outline' | 'dot'",
      default: 'filled',
    },
    radius: { type: SIZE_TYPE, default: 'xl' },
  },
  children: [
    {
      type: 'element',
      tag: 'span',
      passthrough: true,
      attributes: {
        style: {
          ...colorVariables('badge'),
          '--badge-radius': { $expression: '`var(--mk-radius-${radius})`' },
        },
      },
      // The arms name the modifiers. Their styles, and the rest of the badge's,
      // are in `badge.styles.css` beside this file.
      variants: [
        variantFor('size', SIZES),
        variantFor('variant', ['filled', 'light', 'outline', 'dot']),
      ],
      children: [
        when("variant === 'dot'", {
          type: 'element',
          tag: 'span',
          naming: { part: 'dot' },
        }),
        when('leftSection', {
          type: 'element',
          tag: 'span',
          naming: { part: 'section' },
          children: [{ type: 'slot', name: 'leftSection' }],
        }),
        {
          type: 'element',
          tag: 'span',
          naming: { part: 'label' },
          children: [{ type: 'slot' }],
        },
      ],
    },
  ],
});
