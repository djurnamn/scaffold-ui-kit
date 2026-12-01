import { defineTemplate } from '@js-template-engine/types';
import {
  SIZE_TYPE,
  part,
  stylesApiProps,
  when,
} from '../template-helpers/kit';

// The root's layout, and the font size it computes from `size`. The root
// spreads `withoutClass(rest)` and its class list ends with
// `consumerClass(rest)`, after the classes a styling gives it, so the layout
// converts to utilities in the utility styling like every other part's style.
// The consumer's style, which the spread carries, merges after the root's own.
const ROOT = part('root', {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
  fontSize: 'var(--input-font-size)',
  '--input-font-size': { $expression: '`var(--mk-font-size-${size})`' },
});

/**
 * Modeled on Mantine's Radio.Group: a compound root. It owns the two-way `value` and hands the current value,
 * the setter and the shared input `name` to every `Radio` inside through a context, the pattern the
 * js-template-engine getting-started guide describes under "A value that changes".
 */
export default defineTemplate({
  type: 'component',
  name: 'RadioGroup',
  parts: ['Radio'],
  description:
    'A group of `Radio` parts with label, description and error. Controlled with `value` + `onChange` (`v-model`, `bind:value`), or uncontrolled with `defaultValue`. Every radio inside shares one `name`, so arrow keys move between them.',
  imports: [
    "import { consumerClass, withoutClass } from '@scaffold-ui-kit/helpers/runtime';",
  ],
  rest: { tag: 'div' },
  props: {
    value: {
      type: 'string',
      description:
        'The selected radio value (controlled). Leave it out to let the group keep its own.',
      bindable: {
        current: 'selected',
        setter: 'select',
        defaultProp: 'defaultValue',
        changeProp: 'onChange',
      },
    },
    defaultValue: {
      type: 'string',
      default: '',
      description: 'The initially selected value (uncontrolled).',
    },
    name: {
      type: 'string',
      description:
        'The `name` every radio input shares; generated when absent.',
    },
    label: { type: 'string' },
    description: { type: 'string' },
    error: { type: 'string' },
    withAsterisk: { type: 'boolean', default: false },
    size: { type: SIZE_TYPE, default: 'sm' },
    ...stylesApiProps([
      'root',
      'label',
      'required',
      'description',
      'options',
      'error',
    ]),
    onChange: {
      type: '(value: string) => void',
      description: 'Called with the newly selected value.',
    },
  },
  ids: {
    groupName: { prefix: 'mk-radio-group', prop: 'name' },
    labelId: 'mk-radio-group-label',
    descriptionId: 'mk-radio-group-description',
    errorId: 'mk-radio-group-error',
  },
  extensions: {
    react: {
      imports: [
        "import { createContext } from 'react';",
        'export const RadioGroupContext = createContext<{ selected: string | undefined; select: (value: string) => void; name: string | undefined; invalid: boolean }>({ selected: undefined, select: () => {}, name: undefined, invalid: false });',
      ],
    },
    vue: {
      model: 'value',
      imports: [
        "import { provide, type InjectionKey, type Ref } from 'vue';",
        "export const radioGroupKey: InjectionKey<{ selected: Readonly<Ref<string>>; select: (value: string) => void; readonly name: string; readonly invalid: boolean }> = Symbol('radio-group');",
      ],
      script:
        'provide(radioGroupKey, { selected, select, get name() { return groupName.value; }, get invalid() { return Boolean(error); } });',
    },
    svelte: {
      imports: [
        "import { setContext } from 'svelte';",
        "import { toStore } from 'svelte/store';",
        "export const radioGroupKey = Symbol('radio-group');",
      ],
      script:
        'setContext(radioGroupKey, { selected: toStore(() => selected), select, get name() { return groupName; }, get invalid() { return Boolean(error); } });',
    },
  },
  children: [
    {
      type: 'fragment',
      extensions: {
        react: {
          tag: 'RadioGroupContext',
          attributes: {
            value: {
              $expression:
                '{ selected, select, name: groupName, invalid: Boolean(error) }',
            },
          },
        },
      },
      children: [
        {
          type: 'element',
          tag: 'div',
          naming: {},
          attributes: {
            $spread: { $expression: 'withoutClass(rest)' },
            role: 'radiogroup',
            'aria-labelledby': { $expression: 'label ? labelId : undefined' },
            'aria-describedby': {
              $expression:
                "[description ? descriptionId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined",
            },
            'aria-invalid': { $expression: 'error ? true : undefined' },
            class: [...ROOT.class, { $expression: 'consumerClass(rest)' }],
            style: ROOT.style,
          },
          variants: [{ condition: 'error', modifier: 'error' }],
          children: [
            when('label', {
              type: 'element',
              tag: 'div',
              naming: { part: 'label' },
              attributes: {
                id: { $expression: 'labelId' },
                ...part('label', { fontWeight: 500 }),
              },
              children: [
                { type: 'text', expression: 'label' },
                when('withAsterisk', {
                  type: 'element',
                  tag: 'span',
                  naming: { part: 'required' },
                  attributes: {
                    'aria-hidden': 'true',
                    ...part('required', {
                      color: 'var(--mk-color-error)',
                      marginInlineStart: '0.25rem',
                    }),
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
                id: { $expression: 'descriptionId' },
                ...part('description', {
                  margin: 0,
                  color: 'var(--mk-color-dimmed)',
                  fontSize: '0.875em',
                }),
              },
              children: [{ type: 'text', expression: 'description' }],
            }),
            {
              type: 'element',
              tag: 'div',
              naming: { part: 'options' },
              attributes: {
                ...part('options', {
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.5rem',
                  paddingBlock: '0.25rem',
                }),
              },
              children: [{ type: 'slot' }],
            },
            when('error', {
              type: 'element',
              tag: 'p',
              naming: { part: 'error' },
              attributes: {
                id: { $expression: 'errorId' },
                ...part('error', {
                  margin: 0,
                  color: 'var(--mk-color-error)',
                  fontSize: '0.875em',
                }),
              },
              children: [{ type: 'text', expression: 'error' }],
            }),
          ],
        },
      ],
    },
  ],
});
