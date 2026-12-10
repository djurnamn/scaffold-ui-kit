/// <reference types="@scaffold-ui-kit/preview" />
import { defineKit } from 'scaffold-ui-kit';

export default defineKit({
  name: 'mantine-style-kit-example',
  targets: ['react', 'vue', 'svelte', 'html'],
  // Every component's class starts with the kit's word: Alert is mk-alert.
  naming: { namespace: 'mk' },
  stylings: {
    // BEM classes and a stylesheet per component: what the templates say.
    semantic: { styling: ['bem'] },
    // The same templates with every style written as Tailwind utilities.
    utility: {
      styling: ['bem', 'tailwind'],
      // A rule no utility class expresses, such as the Switch drawing its
      // state from the input's `:checked` through sibling and descendant
      // selectors, stays CSS in the component's stylesheet.
      tailwind: { convertStyles: true, unconvertedStyles: 'keep-style' },
      notes: [
        'These components carry Tailwind utility classes: make sure your Tailwind build scans the directory you copied them into.',
      ],
      // The preview shows this styling through a Tailwind build of its own,
      // preview/tailwind.css, compiled by `npm run preview:css`.
      preview: {
        themes: [
          {
            id: 'default',
            label: 'Default',
            css: 'preview/tailwind.generated.css',
          },
        ],
      },
    },
    // The same templates named by SUIT CSS: mk-Checkbox, mk-Checkbox-icon,
    // mk-Button--filled. The stylesheets beside the templates are written
    // for the semantic styling's BEM classes and re-spelled into these.
    suit: { styling: ['suit'] },
  },
  stylesheetPlacement: 'separate-file',
  stylesheetLink: 'both',
  stylingLayer: {
    name: 'mk.components',
    order: ['mk.theme', 'mk.components', 'mk.owned'],
    owned: 'mk.owned',
  },
  add: {
    shared: [{ name: 'themes', source: 'themes' }],
    notes: [
      'Import themes/default.css once at your app root: every component reads its --mk-* variables.',
      'Beside Tailwind, state the layer order before both imports: @layer theme, base, mk.theme, mk.components, mk.owned, components, utilities;',
    ],
  },
  svelte: { mode: 'runes' },
  preview: {
    shell: '@scaffold-ui-kit/preview/shells/charcell',
    sources: [
      {
        id: 'kit',
        label: 'Components',
        order: 0,
        moduleBase: 'mantine-style-kit-example/{styling}',
        templatesDirectory: 'src/components',
        storiesDirectory: 'preview/stories',
      },
    ],
    viewsModule: 'preview/views.tsx',
    themes: [{ id: 'default', label: 'Default', css: 'themes/default.css' }],
    canvas: {
      namePrefix: 'mantine-style-kit-example',
      extraCss: '.mk-story-gutter { padding: 1rem; }',
    },
    // A gutter around every story, so focus rings and shadows are not
    // clipped at the pane's edge.
    mount: { classes: ['mk-story-gutter'], mount: true },
    options: [
      {
        id: 'colorScheme',
        label: 'color scheme',
        values: [
          { value: 'light', label: 'light' },
          { value: 'dark', label: 'dark' },
        ],
        default: 'light',
        scope: 'global',
        apply: { type: 'root-attribute', attribute: 'data-mk-color-scheme' },
      },
      {
        id: 'fontFamily',
        label: 'font',
        values: [
          { value: 'system-ui, sans-serif', label: 'system' },
          { value: 'Georgia, serif', label: 'serif' },
        ],
        default: 'system-ui, sans-serif',
        group: 'kit',
        scope: 'global',
        apply: { type: 'css-var', var: '--mk-font-family' },
      },
    ],
  },
});
