import { defineTemplate } from '@js-template-engine/types';
import {
  COLOR_TYPE,
  SIZES,
  SIZE_TYPE,
  variantFor,
  part,
  stylesApiProps,
  when,
} from '../template-helpers/kit';

/**
 * Modeled on Mantine's Switch: a checkbox with role="switch" drawn as a track and thumb; on/off labels by CSS.
 *
 * The styles are in `switch.styles.css`, beside this file. The template names the parts and the
 * modifiers and keeps the values computed from props; the stylesheet draws the state from the
 * input's `:checked`, through the track that follows it.
 */
export default defineTemplate({
  type: 'component',
  name: 'Switch',
  description:
    'A toggle switch (`<input type="checkbox" role="switch">`) with label, description and error, `onLabel`/`offLabel` inside the track, and size, color and radius props. Controlled with `checked` + `onCheckedChange`, or uncontrolled with `defaultChecked`. Non-prop attributes (`name`, `value`, `aria-*`, handlers, ...) land on the `<input>`; `class`, `style` and `data-*` on the root, as in Mantine.',
  props: {
    label: { type: 'string' },
    description: { type: 'string' },
    error: { type: 'string' },
    checked: {
      type: 'boolean',
      description:
        'The checked state (controlled). Leave it out to let the switch keep its own.',
      bindable: {
        current: 'isChecked',
        setter: 'setChecked',
        defaultProp: 'defaultChecked',
        changeProp: 'onCheckedChange',
      },
    },
    defaultChecked: {
      type: 'boolean',
      default: false,
      description: 'The initial checked state (uncontrolled).',
    },
    disabled: { type: 'boolean', default: false },
    id: { type: 'string', description: 'The input id; generated when absent.' },
    size: { type: SIZE_TYPE, default: 'sm' },
    color: { type: COLOR_TYPE, default: 'blue' },
    radius: { type: SIZE_TYPE, default: 'xl' },
    labelPosition: { type: "'left' | 'right'", default: 'right' },
    onLabel: { type: 'string', description: 'Text in the track while on.' },
    offLabel: { type: 'string', description: 'Text in the track while off.' },
    ...stylesApiProps([
      'root',
      'body',
      'track',
      'thumb',
      'trackLabel',
      'input',
      'labelWrapper',
      'label',
      'description',
      'error',
    ]),
    onCheckedChange: {
      type: '(checked: boolean) => void',
      description: 'Called with the new checked state.',
    },
  },
  script:
    'function handleChange(event: { currentTarget: EventTarget | null }) {\n  setChecked((event.currentTarget as HTMLInputElement).checked);\n}',
  ids: { inputId: { prefix: 'mk-switch', prop: 'id' } },
  extensions: { vue: { model: 'checked' } },
  children: [
    {
      type: 'element',
      tag: 'div',
      passthrough: true,
      attributes: {
        ...part('root', {
          '--switch-height': {
            $expression:
              "({ xs: '1rem', sm: '1.25rem', md: '1.5rem', lg: '1.875rem', xl: '2.25rem' })[size]",
          },
          '--switch-color': {
            $expression: '`var(--mk-color-${color}-filled)`',
          },
          '--switch-radius': { $expression: '`var(--mk-radius-${radius})`' },
        }),
      },
      variants: [
        variantFor('size', SIZES),
        { condition: 'error', modifier: 'error' },
        { condition: "labelPosition === 'left'", modifier: 'label-left' },
        { condition: 'onLabel || offLabel', modifier: 'with-track-labels' },
      ],
      children: [
        {
          type: 'element',
          tag: 'div',
          naming: { part: 'body' },
          attributes: {
            ...part('body'),
          },
          children: [
            {
              type: 'element',
              tag: 'div',
              naming: { part: 'track-wrapper' },
              children: [
                {
                  type: 'element',
                  tag: 'input',
                  // Mantine: class, style and data-* stay on the root; every other consumer attribute lands here.
                  passthrough: { attributes: ['*'], handle: 'routed' },
                  naming: { part: 'input' },
                  attributes: {
                    type: 'checkbox',
                    role: 'switch',
                    id: { $expression: 'inputId' },
                    checked: { $expression: 'isChecked' },
                    disabled: { $expression: 'disabled' },
                    'aria-invalid': { $expression: 'error ? true : undefined' },
                    'aria-describedby': {
                      $expression:
                        "[description ? `${inputId}-description` : '', error ? `${inputId}-error` : ''].filter(Boolean).join(' ') || undefined",
                    },
                    ...part('input'),
                  },
                  events: [{ name: 'change', handler: 'handleChange' }],
                },
                {
                  type: 'element',
                  tag: 'span',
                  naming: { part: 'track' },
                  attributes: {
                    'aria-hidden': 'true',
                    ...part('track'),
                  },
                  children: [
                    {
                      type: 'element',
                      tag: 'span',
                      naming: { part: 'thumb' },
                      attributes: {
                        ...part('thumb'),
                      },
                    },
                    when('onLabel', {
                      type: 'element',
                      tag: 'span',
                      naming: { part: 'track-label', modifiers: ['on'] },
                      attributes: {
                        ...part('trackLabel'),
                      },
                      children: [{ type: 'text', expression: 'onLabel' }],
                    }),
                    when('offLabel', {
                      type: 'element',
                      tag: 'span',
                      naming: { part: 'track-label', modifiers: ['off'] },
                      attributes: {
                        ...part('trackLabel'),
                      },
                      children: [{ type: 'text', expression: 'offLabel' }],
                    }),
                  ],
                },
              ],
            },
            {
              type: 'element',
              tag: 'div',
              naming: { part: 'label-wrapper' },
              attributes: {
                ...part('labelWrapper'),
              },
              children: [
                when('label', {
                  type: 'element',
                  tag: 'label',
                  naming: { part: 'label' },
                  attributes: {
                    for: { $expression: 'inputId' },
                    ...part('label'),
                  },
                  children: [{ type: 'text', expression: 'label' }],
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
        },
      ],
    },
  ],
});
