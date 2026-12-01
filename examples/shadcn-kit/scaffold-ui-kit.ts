/// <reference types="@scaffold-ui-kit/preview" />
import { defineKit } from 'scaffold-ui-kit';

export default defineKit({
  name: 'shadcn-style-kit-example',
  targets: ['react', 'vue', 'svelte', 'html'],
  stylesheetPlacement: 'separate-file',
  defaultStyling: 'utility',
  stylings: {
    // Tailwind utility classes in the markup, for a project with a Tailwind build.
    utility: {
      styling: ['tailwind'],
      // A consumer's class replaces a utility of the kit it collides with.
      tailwind: {
        classMerge: { importSource: 'tailwind-merge', name: 'twMerge' },
      },
      notes: [
        'Import tokens.css from your Tailwind v4 entry stylesheet, after @import "tailwindcss", and add an @source for the folder the components were copied to.',
      ],
    },
    // The same utilities compiled to a stylesheet per component, keyed on BEM classes: no Tailwind build.
    semantic: {
      styling: ['bem', 'tailwind'],
      tailwind: {
        output: 'styles',
        // Every element carries the part of Tailwind's preflight that
        // applies to it, so the kit writes no reset of its own.
        compiler: { theme: 'src/styles/tokens.css', preflightReset: true },
        // A shadow, ring or transform whose utilities sit in one rule is
        // one declaration with its value, without Tailwind's --tw- layers.
        plainComposition: true,
      },
      // The build adds the compiled tailwind-theme.css; tokens.css is the
      // Tailwind source of it and has no use here. lib comes with a
      // component that imports it.
      shared: [{ name: 'lib', source: 'src/lib', copy: 'reached' }],
    },
  },
  add: {
    // A consumer copies a component whole: a compound's parts come with its root.
    ownership: 'full',
    shared: [
      { name: 'lib', source: 'src/lib' },
      { name: 'tokens', source: 'src/styles/tokens.css' },
    ],
  },
  preview: {
    shell: '@scaffold-ui-kit/preview/shells/charcell',
    sources: [
      {
        id: 'kit',
        label: 'Components',
        order: 0,
        moduleBase: 'shadcn-style-kit-example/{styling}',
        templatesDirectory: 'src/components',
        storiesDirectory: 'preview/stories',
      },
    ],
    // Tailwind's build of preview/tailwind.css (`npm run preview:css`).
    themes: [
      {
        id: 'tailwind',
        label: 'Tailwind',
        css: 'preview/tailwind.generated.css',
      },
    ],
    canvas: { namePrefix: 'shadcn-style-kit-example' },
    // A `dark` class on the frame's root, which src/styles/tokens.css reads
    // for its dark values and the `dark:` variant.
    options: [
      {
        id: 'mode',
        label: 'mode',
        default: false,
        scope: 'global',
        apply: { type: 'class', on: 'root', className: 'dark' },
      },
    ],
    // Tailwind's own breakpoints, so a story can be checked at each.
    paneWidths: [
      { label: 'mobile', width: 375 },
      { label: 'sm', width: 640 },
      { label: 'md', width: 768 },
      { label: 'lg', width: 1024 },
    ],
  },
});
