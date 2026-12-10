# shadcn-style kit example

A small UI kit in the style of [shadcn/ui](https://ui.shadcn.com): Tailwind
utility classes, variants, polymorphic triggers and Radix-style compound
components. Each component is written once as a typed template in
`src/components/`, and [scaffold-ui-kit](https://www.npmjs.com/package/scaffold-ui-kit)
builds it for React 19, Vue 3.5, Svelte 5 and plain HTML, in two stylings:
with the Tailwind classes in the markup, or as plain CSS that needs no
Tailwind build. Whoever copies a component chooses.

This example is inspired by shadcn/ui. **It is not a port of shadcn/ui.** It
shows how a shadcn-style kit can be written once and built for several
frameworks, up to a point, with a modest set of components. It is not
affiliated with or endorsed by shadcn/ui. If you want to build and maintain a
full port, you're free to use this code as a starting point. The class
strings, tokens and component designs come from shadcn/ui under its MIT
license; [LICENSE-NOTICES.md](LICENSE-NOTICES.md) holds the notice and lists
which parts derive from it.

## Components

| Component | Parts | What to look at |
|---|---|---|
| Button | | `as` renders a tag or a component; `variant` and `size` are variants of the root, one arm of utilities per value |
| Badge | | `variant` as a variant of the root |
| Card | | named `action` and `footer` slots, each wrapper rendered only when filled |
| Alert | | an `icon` slot placed as a direct child, so `has-[>svg]:` utilities apply; `variant` as a variant of the root |
| Input | | a native input with a two-way `value` |
| Switch | | a `role="switch"` button with a two-way `checked` |
| Accordion | | native `<details name>` sections with a two-way list of open values |
| Tabs | TabsList, TabsTrigger, TabsContent | a compound sharing the selected tab through a context; arrow keys, Home and End move between tabs through the shared `moveTabsFocus()`; the root takes a consumer's class through `consumerClass` and `withoutClass` |
| Dialog | DialogTrigger, DialogContent, DialogTitle, DialogClose | a compound on the native `<dialog>`, with an `as={Button}` trigger |

## What it demonstrates

- **Variants on the node.** Where shadcn/ui builds a class string with cva,
  a template lists the utilities under `variants`: one arm per value of
  `variant` and of `size`, each with its `extensions.tailwind.classes`.
  Button and Badge keep their cva configurations as written and pass them
  to `fromCva` from `@js-template-engine/extension-tailwind/cva`, which
  returns those variants and the props they read (`variant` and `size` for
  Button, `variant` for Badge). The `utility` styling renders an arm's
  utilities while its value is the prop's; the `semantic` styling gives
  the arm a class, `button--outline`, and compiles its utilities into that
  class's rule. See `src/components/button.ts` and `badge.ts`; Alert
  writes its variants by hand.
- **A name for every styled element.** `naming` says which part of the
  component an element is (`naming: { part: 'header' }`), and a root takes
  the template's own name, so the classes are `card`, `card__header`,
  `tabs__trigger`, `dialog__content`. The names render nothing in the
  `utility` styling and are the classes and selectors of the `semantic`
  one. A compound's parts name their root's component
  (`naming: { component: 'Tabs', part: 'list' }`), so TabsList is
  `tabs__list`.
- **A shared module.** `src/lib/index.ts` holds `syncModal()` and
  `moveTabsFocus()`. Templates import it by the package's own name
  (`shadcn-style-kit-example/lib`, an `exports` entry), and the `add.shared`
  entry in `scaffold-ui-kit.ts` copies it next to a consumer's
  components and rewrites that import. See `src/components/tabs-list.ts`.
- **`as` in place of `asChild`.** Button, DialogTrigger and DialogClose
  declare their tag as `{ $expression: "as ?? 'button'", componentValued: true }`,
  so `<DialogTrigger as={Button} variant="outline">` renders the kit's Button
  with the trigger's behavior, in every target. React types `as` by the
  tag or component it gets.
- **Two-way state without per-target code.** A prop with `bindable`
  (`src/components/switch.ts`, `input.ts`, `accordion.ts`) becomes
  `useState` with `checked` / `onCheckedChange` in React, `v-model:checked`
  in Vue and `bind:checked` in Svelte, with `defaultChecked` for the
  uncontrolled case. `extensions.vue.model` lets Vue users write a bare
  `v-model`.
- **Compound components.** `src/components/tabs.ts` and `dialog.ts` provide a
  context, and each part reads it in a short script per target. The root's
  outer node is a `fragment` that becomes `<TabsContext value={...}>` in
  React only. The Svelte scripts have `legacy` and `runes` blocks, so the kit
  builds in either Svelte mode.
- **Ids per instance.** `ids: { baseId: 'tabs' }` gives each Tabs its own
  prefix for `aria-controls` and `aria-labelledby`. Accordion's
  `ids: { groupName: { prefix: 'accordion', prop: 'name' } }` names the
  sections' shared `name` unless the consumer passes one.
- **A consumer's class on the root.** Button, Badge and most other roots
  are `passthrough` roots: the consumer's other attributes, `class` and
  `style` land on the element, and React types `<Button as="a" href="#">`
  by the anchor. Tabs renders a context around its element, so its element
  spreads the leftover attributes itself and puts the consumer's `class` or
  `className` after its own classes with `consumerClass` and
  `withoutClass` from `@scaffold-ui-kit/helpers/runtime`, the same way on
  every target. See `tabs.ts`.
- **The later class wins a collision.** The `utility` styling sets
  `tailwind.classMerge` to `tailwind-merge`'s `twMerge`. A node whose
  utilities meet a class decided at run time passes them through it, in
  React, Vue and Svelte: `<Button className="h-12">` renders `h-12` and no
  `h-9`, as a shadcn/ui component does, and a variant arm's utility would
  replace one of the node's the same way. Here the nodes that call it are
  the roots that take the consumer's class. The html output runs no
  function and keeps every class. The `semantic` styling has no utilities
  in its class list and no such import: there a consumer's class meets the
  component's stylesheet in the cascade.
- **Leaning on the platform.** Accordion uses `<details name>` for
  exclusivity, keyboard support and find-in-page, and animates height through
  `::details-content`. DialogContent opens the native `<dialog>` with
  `showModal()` through the shared `syncModal()` helper, so the top layer,
  focus trapping and the inert page come from the browser.
- **Tailwind as written.** Arbitrary variants such as
  `[&_svg:not([class*='size-'])]:size-4`, `has-data-[slot=card-action]:` and
  `group-open:rotate-180` sit in the templates unchanged, and the `semantic`
  styling compiles them with the installed Tailwind
  (`.button svg:not([class*='size-'])`, `.card__header:has([data-slot="card-action"])`).
  The tokens and the `dark` variant live in `src/styles/tokens.css`.
- **Stories.** `preview/stories/` gives each component its stories:
  controlled scenarios (a click in any target's pane moves every pane), a
  dark scenario through the `mode` option, and slot content that composes kit
  components. The `preview` block in `scaffold-ui-kit.ts` declares the
  themes, the `mode` option and pane widths at Tailwind's breakpoints.

## One kit, two stylings

`scaffold-ui-kit.ts` names the stylings under `stylings`, and `npm run build`
builds every component for every target in each:

```ts
stylesheetPlacement: 'separate-file',
defaultStyling: 'utility',
stylings: {
  utility: {
    styling: ['tailwind'],
    tailwind: {
      classMerge: { importSource: 'tailwind-merge', name: 'twMerge' },
    },
    notes: ['Import tokens.css from your Tailwind v4 entry stylesheet, ...'],
  },
  semantic: {
    styling: ['bem', 'tailwind'],
    tailwind: {
      output: 'styles',
      compiler: { theme: 'src/styles/tokens.css', preflightReset: true },
      plainComposition: true,
    },
    shared: [{ name: 'lib', source: 'src/lib', copy: 'reached' }],
  },
},
```

- **`utility`**, the default, is the kit as a Tailwind kit: the utilities are
  classes in the markup, and the project that copies a component runs
  Tailwind over it with the kit's `tokens.css`.
- **`semantic`** converts the same utilities to CSS with the `tailwindcss`
  installed in the kit, against the kit's own theme. Each component gets a
  stylesheet keyed on its BEM names, and the build writes the theme those
  stylesheets read to `dist/semantic/stylesheets/tailwind-theme.css`: the
  `:root` and `.dark` token blocks and the base rules, as plain CSS. The kit
  writes no reset: with `preflightReset`, every element of a component
  carries the part of Tailwind's preflight that applies to it, in the
  `base.reset` cascade layer of its own stylesheet, and the theme file
  holds the rest, the `html` and `body` rules. Load the theme file
  ahead of layered stylesheets of your own, so its layer order keeps the
  reset below them. With `plainComposition`, a shadow, ring or transform
  whose utilities sit in one rule is a plain declaration with its value,
  in place of Tailwind's `--tw-` custom properties and their `@property`
  rules: Card's `shadow-sm` is
  `box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)`.
  `classSource`, which reads utilities written in `class` strings, is off,
  since this kit states them under `extensions.tailwind.classes` and
  `variants`; the
  [Tailwind extension's documentation](https://github.com/djurnamn/js-template-engine/blob/main/packages/extension-tailwind/documentation/converting-through-the-tailwind-compiler.md)
  describes both. Its `shared` list, in place of the kit's
  `add.shared`, leaves `tokens.css` out and copies the shared module only
  to a component that imports it. The `group` and `peer` markers are the only
  utility names left in the markup, since `group-open:` selectors target
  them.

The same Button, from `dist/utility/react/Button.tsx` (the class list is
shortened here):

```tsx
<RootTag
  {...rest}
  className={twMerge("inline-flex items-center justify-center whitespace-nowrap rounded-md text-sm font-medium ...", variant === 'default' ? 'bg-primary text-primary-foreground' : '', ..., variant === 'outline' ? 'border bg-background' : '', ..., size === 'sm' ? 'gap-1.5 h-8 px-3' : '', size === 'lg' ? 'h-10 px-6' : '', size === 'icon' ? 'size-9' : '', className)}
  data-slot="button"
  style={style}
  ref={ref}
>
```

and from `dist/semantic/react/Button.tsx`, which imports `./Button.css`:

```tsx
<RootTag
  {...rest}
  className={'button' + (variant === 'default' ? ' button--default' : '') + (variant === 'destructive' ? ' button--destructive' : '') + ... + (size === 'icon' ? ' button--size-icon' : '') + (className ? ' ' + className : '')}
  data-slot="button"
  style={style}
  ref={ref}
>
```

```css
.button--outline {
  border-style: solid;
  border-width: 1px;
  background-color: var(--background);
  --tw-shadow: 0 1px 2px 0 var(--tw-shadow-color, rgb(0 0 0 / 0.05));
  box-shadow: var(--tw-inset-shadow, 0 0 #0000), var(--tw-inset-ring-shadow, 0 0 #0000), var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), var(--tw-shadow);
}

@media (hover: hover) {
  .button--outline:hover {
    background-color: var(--accent);
    color: var(--accent-foreground);
  }
}

.button--outline:is(.dark *) {
  border-color: var(--input);
  background-color: color-mix(in oklab, var(--input) 30%, transparent);
}

.button--size-sm {
  height: calc(0.25rem * 8);
  gap: calc(0.25rem * 1.5);
  padding-inline: calc(0.25rem * 3);
}
```

The outline arm's `shadow-xs` keeps Tailwind's composition: the Button's
focus ring, `focus-visible:ring-[3px]`, sits in the `.button:focus-visible`
rule and has to combine with the shadow on a focused outline button, so
`plainComposition` leaves both as custom properties. Its `border` is
plain, as `border-style: solid`.

A utility that two arms of one variant disagree on belongs to the arms, not
to the node: the Button's `gap-2` sits on the `default`, `lg` and `icon`
sizes and `gap-1.5` on `sm`. As classes, both would be on the element and
Tailwind's stylesheet would pick one by its own order, whatever the prop
says.

A consumer picks a styling once, when `initialize` asks, or for one run with
`add --styling semantic`; see
[Use the components in an app](#use-the-components-in-an-app).

### What the build writes

A kit with `stylings` builds into `dist/<styling>/<target>/`, and nothing is
built at `dist/<target>/`:

- Package imports name the styling:
  `shadcn-style-kit-example/utility/react` and
  `shadcn-style-kit-example/semantic/react`, and likewise for `vue` and
  `svelte`. `shadcn-style-kit-example/lib` and `/tokens.css` belong to no
  styling and have one path each.
- `add` copies from the styling the consumer chose and records it with the
  copy. `utility` is the default styling, so `status` and `update` look
  there for a copy that names none.
- The shared module holds behavior only (`syncModal()`,
  `moveTabsFocus()`). The classes of a component are its `variants`, and
  the built `utility` components import `tailwind-merge` themselves, so the
  kit ships no `cn()`, `buttonVariants()` or `clsx`.

## Build and check

The kit needs scaffold-ui-kit 2.4.0 or later, the first version with
`stylings`, `variants`, `naming` and `tailwind.classMerge`.

```bash
npm install
npm run build          # render every template into dist/<styling>/react, vue, svelte and html
npm run typecheck      # tsc on the templates, then tsc, vue-tsc and svelte-check on dist/
npm run check          # scaffold-ui-kit-preview check --strict: stories against components, in every styling
npm test               # vitest: every target renders the same markup, in each styling
npm run test:browser   # Playwright: axe and the keyboard over every story, in each target
```

The `tests/` suite renders each component on the server in React, Vue and
Svelte with `@scaffold-ui-kit/testing` and compares the markup, once per
styling. `typecheck` compiles the built targets of both stylings as a strict
consumer would, each `tsconfig.*.json` extending
`@scaffold-ui-kit/testing/tsconfig.consumer.json`, which keeps Vue's
`strictTemplates` on and allows the `data-slot` the components mark their
elements with; `vite/client` types the stylesheet imports of the `semantic`
styling.

The browser sweep (`tests/browser/sweep.spec.ts`) serves the preview and, for
each story in React, Vue and Svelte, fails on a story that throws, runs axe,
walks Tab and Shift+Tab, and scans color contrast again in dark mode. What it
accepts is listed in `KNOWN` with a reason, and an entry that no longer occurs
fails the sweep too. Run `npx playwright install chromium` once before it.

The kit builds Svelte in legacy mode, the default. Set `svelte: { mode: 'runes' }`
in `scaffold-ui-kit.ts` to build runes components instead.

## Preview

```bash
npm run preview           # build, compile the Tailwind stylesheet, serve the preview
npm run preview:semantic  # the same, opening on the semantic styling
npm run preview:build     # both stylings as a static site in .preview-static/
```

The preview shows each story in the React, Vue, Svelte and HTML panes side by
side, with the printed source for each target. Both stylings are in one
run: a `styling` option in the top bar switches every pane between them,
and `--styling semantic` only picks the one it opens on.
Both stylings load the preview's Tailwind stylesheet, since the stories' own
content (a layout around a component, an icon's size) is written in
utilities; under `semantic` the components themselves are styled by
their own stylesheets.

## Use the components in an app

`add` copies built components into a project, in the styling you choose.
Build the kit, then run its `add` command from your app's folder:

```bash
node path/to/shadcn-kit/bin/add.mjs add button input --target react
node path/to/shadcn-kit/bin/add.mjs add tabs --target vue --styling semantic
node path/to/shadcn-kit/bin/add.mjs add --list
```

A kit published to npm runs the same command as `npx <kit-name> add`.
`add --list` names both stylings with their components. `initialize` asks
which one you copy and writes your answer to your settings; `--styling`
names one for a single run. With neither, `add` follows the copies you
already have, and starts with `utility`, the default.

The kit is built for full ownership (`add.ownership: 'full'` in
`scaffold-ui-kit.ts`): a compound comes whole, so `add tabs` copies the root
and its parts together. Components land in `src/components/ui` until
`initialize` sets another layout. `status` lists every copy, its styling and
whether you edited it, and `update` brings copies to a newer kit in the
styling they were made in, merging your edits; an edit on a line the kit
also changed leaves conflict markers to resolve.

`add` prints the packages the copied files import: `@scaffold-ui-kit/helpers`,
and `tailwind-merge` in the `utility` styling.

### The `utility` styling

The components come with the shared module and `tokens.css`: `add button`
copies `Button.tsx`, `lib/index.ts` and `tokens.css`. Load Tailwind and the
tokens in your entry stylesheet:

```css
@import "tailwindcss";
@import "./components/ui/tokens.css";
@source "./components/ui";
```

### The `semantic` styling

Each component comes with its stylesheet, which it imports itself
(`Button.tsx` beside `Button.css`), and the first one brings
`tailwind-theme.css`. The shared module comes with the components that call
it, Dialog and Tabs, so `add button` copies `Button.tsx`, `Button.css` and
`tailwind-theme.css`, and `add tabs` copies the four parts with their
stylesheets, `tailwind-theme.css` and `lib/index.ts`. Load the theme file
once, such as from your entry stylesheet:

```css
@import "./components/ui/tailwind-theme.css";
```

Nothing else is needed: no Tailwind, no PostCSS plugin and no reset. The
theme file holds the kit's base rules in the `base` cascade layer, the page
defaults of Tailwind's preflight (the font stack and line height of `html`,
the margin of `body`) in `base.reset`, and the tokens as custom properties
on `:root`, with the dark values under a `dark` class. Each component's
stylesheet resets its own elements in `base.reset` too. Rules of your own
outside a layer win over the layered ones. `tokens.css`,
the theme's Tailwind source, is not copied in this styling: the styling's
own `shared` list in `scaffold-ui-kit.ts` names the shared module alone.

To move a copy from one styling to the other, add it again with
`--styling`: an unedited copy is replaced in place.

A Vue project type-checking with `strictTemplates` needs
`"dataAttributes": ["data-*"]` in its own `vueCompilerOptions`: the copied
components mark their elements with `data-slot`.

## Targets

- `react` - `.tsx` function components for React 19
- `vue` - single-file components for Vue 3.5
- `svelte` - Svelte 5 components, legacy mode by default
- `html` - plain markup for copying into a page: with the Tailwind classes in the `utility` styling, with a linked stylesheet in the `semantic` one
