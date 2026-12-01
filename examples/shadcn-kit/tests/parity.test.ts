import { beforeAll, describe, expect, it } from 'vitest';
import { createRenderer, slot } from '@scaffold-ui-kit/testing/render';
import {
  canonicalNodes,
  GENERATED_IDENTIFIER,
  rootAttributes,
} from '@scaffold-ui-kit/testing/parity';

// Both stylings are built from the same templates, so each has to hold.
const stylings = ['utility', 'semantic'] as const;
type Styling = (typeof stylings)[number];

const createStylingRenderer = (styling: Styling) =>
  createRenderer({
    react: async (name) =>
      (await import(`../dist/${styling}/react/${name}.tsx`))[name],
    vue: async (name) =>
      (await import(`../dist/${styling}/vue/${name}.vue`)).default,
    svelte: async (name) =>
      (await import(`../dist/${styling}/svelte/${name}.svelte`)).default,
  });

// Svelte's legacy mode numbers its generated ids from a counter, which the
// comparison reads as written, so each id, with an item's index after it,
// becomes the token React's and Vue's generated ids compare as.
const svelteNodes = (markup: string) =>
  canonicalNodes(
    markup.replace(
      /\b(tabs|dialog|accordion)-\d+(?:-\d+)*\b/g,
      `$1-${GENERATED_IDENTIFIER}`
    )
  );

const cases: Array<[string, Record<string, unknown>]> = [
  ['Button', { children: slot('Save') }],
  ['Button', { as: 'a', href: '#', variant: 'link', children: slot('Docs') }],
  ['Badge', { variant: 'secondary', children: slot('New') }],
  ['Alert', { variant: 'destructive', title: slot('Heads up'), children: slot('Body') }],
  ['Card', { title: 'Title', action: slot('Act'), footer: slot('Foot'), children: slot('Body') }],
  ['Switch', { defaultChecked: true, 'aria-label': 'Wifi' }],
  [
    'Accordion',
    {
      type: 'single',
      defaultValue: ['a'],
      items: [
        { value: 'a', title: 'A', content: 'a' },
        { value: 'b', title: 'B', content: 'b', disabled: true },
      ],
    },
  ],
];

describe.each(stylings)('the %s styling', (styling) => {
  const renderer = createStylingRenderer(styling);

  beforeAll(
    () =>
      renderer.load(
        'Button',
        'Badge',
        'Card',
        'Alert',
        'Switch',
        'Accordion',
        'Tabs',
        'TabsTrigger'
      ),
    60_000
  );

  describe('every target renders the same markup', () => {
    it.each(cases)('%s %j', async (name, props) => {
      const { react, vue, svelte } = await renderer.renderAll(name, props);
      expect(canonicalNodes(vue!)).toEqual(canonicalNodes(react!));
      expect(svelteNodes(svelte!)).toEqual(canonicalNodes(react!));
    });

    it('a compound part renders inside its root', async () => {
      const host = { host: { name: 'Tabs', props: { defaultValue: 'a' } } };
      const props = { value: 'a', children: slot('A') };
      const react = await renderer.render('react', 'TabsTrigger', props, host);
      const vue = await renderer.render('vue', 'TabsTrigger', props, host);
      const svelte = await renderer.render(
        'svelte',
        'TabsTrigger',
        props,
        host
      );
      expect(canonicalNodes(vue)).toEqual(canonicalNodes(react));
      expect(svelteNodes(svelte)).toEqual(canonicalNodes(react));
    }, 20_000);
  });

  describe("a consumer's class joins the root's own", () => {
    it.each([
      ['Button', { utility: 'h-9', semantic: 'button--size-default' }],
      ['Badge', { utility: 'rounded-md', semantic: 'badge--default' }],
      ['Tabs', { utility: 'gap-2', semantic: 'tabs' }],
    ])('%s', async (name, own) => {
      const props = { children: slot('x') };
      const roots = await Promise.all([
        renderer.render('react', name, { ...props, className: 'mt-4' }),
        renderer.render('vue', name, { ...props, class: 'mt-4' }),
        renderer.render('svelte', name, { ...props, class: 'mt-4' }),
      ]);
      for (const markup of roots) {
        const { classes } = rootAttributes(markup);
        expect(classes.has('mt-4')).toBe(true);
        expect(classes.has(own[styling])).toBe(true);
      }
    });
  });

  // The utility styling passes a root's classes through tailwind-merge
  // (`tailwind.classMerge`), so the consumer's `h-12` takes the place of the
  // Button's `h-9`. The semantic styling has no utility in its class list:
  // the consumer's class joins the Button's names as before.
  describe("a consumer's class that collides with one of the root's", () => {
    it.each(['react', 'vue', 'svelte'] as const)('Button in %s', async (target) => {
      const markup = await renderer.render(target, 'Button', {
        children: slot('Save'),
        [target === 'react' ? 'className' : 'class']: 'h-12',
      });
      const classes = [...rootAttributes(markup).classes];
      expect(classes.at(-1)).toBe('h-12');
      if (styling === 'utility') {
        expect(classes).not.toContain('h-9');
        expect(classes).toEqual(expect.arrayContaining(['px-4', 'py-2', 'gap-2']));
      } else {
        expect(classes).toEqual([
          'button',
          'button--default',
          'button--size-default',
          'h-12',
        ]);
      }
    });
  });
});

describe('the semantic styling needs no Tailwind', () => {
  it('renders the names, and no utility class', async () => {
    const renderer = createStylingRenderer('semantic');
    await renderer.load('Button');
    const markup = await renderer.render('react', 'Button', {
      variant: 'outline',
      size: 'sm',
      children: slot('Save'),
    });
    expect([...rootAttributes(markup).classes]).toEqual([
      'button',
      'button--outline',
      'button--size-sm',
    ]);
  }, 60_000);
});
