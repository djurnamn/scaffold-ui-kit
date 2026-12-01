import { defineTemplate } from '@js-template-engine/types';
import { SIZE_TYPE, part, stylesApiProps, when } from '../template-helpers/kit';

/**
 * Modeled on Mantine's Input.Wrapper: label, description and error around any control, with the ids a
 * control needs to point aria-describedby at them. The control goes in the default slot.
 *
 * The styles are in `input-wrapper.styles.css`, beside this file: the template names the parts and
 * keeps the one value that is computed from a prop.
 */
export default defineTemplate({
  type: 'component',
  name: 'InputWrapper',
  description:
    'Label, description and error around a form control (the default slot). Give the control `id={inputId}` and `aria-describedby` built from `${inputId}-description` / `${inputId}-error`.',
  props: {
    inputId: {
      type: 'string',
      required: true,
      description: 'The id of the control in the default slot.',
    },
    label: { type: 'string' },
    description: { type: 'string' },
    error: { type: 'string' },
    required: { type: 'boolean', default: false },
    withAsterisk: { type: 'boolean' },
    size: { type: SIZE_TYPE, default: 'sm' },
    ...stylesApiProps(['root', 'label', 'required', 'description', 'error']),
  },
  children: [
    {
      type: 'element',
      tag: 'div',
      passthrough: true,
      attributes: {
        class: [{ $expression: 'classNames?.root' }],
        style: {
          '--input-font-size': { $expression: '`var(--mk-font-size-${size})`' },
          $expression: 'styles?.root',
        },
      },
      variants: [{ condition: 'error', modifier: 'error' }],
      children: [
        when('label', {
          type: 'element',
          tag: 'label',
          naming: { part: 'label' },
          attributes: {
            for: { $expression: 'inputId' },
            ...part('label'),
          },
          children: [
            { type: 'text', expression: 'label' },
            when('withAsterisk ?? required', {
              type: 'element',
              tag: 'span',
              naming: { part: 'required' },
              attributes: {
                'aria-hidden': 'true',
                ...part('required'),
              },
              children: [{ type: 'text', content: '*' }],
            }),
          ],
        }),
        when('description', {
          type: 'element',
          tag: 'p',
          naming: { part: 'description' },
          attributes: {
            id: { $expression: '`${inputId}-description`' },
            ...part('description'),
          },
          children: [{ type: 'text', expression: 'description' }],
        }),
        { type: 'slot' },
        when('error', {
          type: 'element',
          tag: 'p',
          naming: { part: 'error' },
          attributes: {
            id: { $expression: '`${inputId}-error`' },
            ...part('error'),
          },
          children: [{ type: 'text', expression: 'error' }],
        }),
      ],
    },
  ],
});
