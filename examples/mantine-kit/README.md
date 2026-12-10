# Mantine-style kit example

A small UI kit in the style of [Mantine](https://mantine.dev), written once as
TypeScript templates and built with scaffold-ui-kit for React, Vue 3.5,
Svelte 5 (runes mode) and a plain HTML reference. The kit is written in CSS
and delivered in three stylings: as BEM classes with a stylesheet per
component, as Tailwind utility classes, and as SUIT CSS classes with a
stylesheet per component.

This example is inspired by Mantine and is **not a port** of it. It shows how
a Mantine-style, props-driven kit can be written once and built for several
frameworks, up to a point. It is not affiliated with or endorsed by Mantine.
If you want to build and maintain a full port, you are free to use this code
as a starting point. The theme values come from Mantine's default theme; see
[LICENSE-NOTICES.md](LICENSE-NOTICES.md), which lists the changes. The `filled`,
`dimmed` and error colors differ from Mantine's defaults, darker in the light
scheme and lighter in the dark, so text on them meets WCAG AA contrast.

## What it shows

- **A props-driven API.** `size`, `color`, `radius` and `variant` become CSS
  variables and BEM modifiers, and every value reads a `--mk-*` token from the
  theme. See `src/components/button.ts`, the `variantFor` helper in
  `src/template-helpers/kit.ts`, and `themes/default.css` (light and
  `[data-mk-color-scheme='dark']`).
- **Three stylings from one set of templates.** A modifier a prop turns on
  is a `variants` arm that names it and carries its style, so the same
  template builds as BEM classes with a stylesheet, as Tailwind utilities,
  and as SUIT CSS classes. See [Three stylings](#three-stylings).
- **Styles in a stylesheet beside the template.** `Badge`, `InputWrapper`
  and `Switch` keep their rules in a `.styles.css` file, and their templates
  hold names and variants. See
  [Styles beside the template](#styles-beside-the-template).
- **A Styles API.** Every form component takes `classNames` and `styles`
  keyed by inner part name (`root`, `label`, `input`, `description`, ...).
  `stylesApiProps` and `part` in `src/template-helpers/kit.ts` write both
  for each part. A `--custom` property given in `styles` wins over the
  component's own.
- **Form fields with label, description and error built in.** `TextInput`
  and `NumberInput` render `InputWrapper` around their control
  (`src/components/text-input.ts`, `src/components/input-wrapper.ts`).
- **Ids per instance.** `ids` declares the input id and the ids a field
  points `aria-describedby` at. React, Vue and Svelte generate them, and the
  HTML reference writes numbered ids in their place
  (`src/components/radio-group.ts`).
- **The input as the target.** The root takes the consumer's `class`,
  `style` and `data-*`; every other attribute, and the `ref`, reach the
  `<input>` through `passthrough: { attributes: ['*'], handle: 'routed' }`.
  A consumer's `aria-describedby` joins the field's own ids
  (`src/components/checkbox.ts`); the Checkbox story's `joined-ids` scenario
  names a hint the story renders beside the checkbox with `around`.
- **Two-way values.** `bindable` gives each field a controlled and an
  uncontrolled form: `value` and `onValueChange` in React, `v-model` in Vue,
  `bind:value` in Svelte. `SegmentedControl` is built on native radios, so
  it has one tab stop and arrow keys move the selection
  (`src/components/segmented-control.ts`).
- **Derived values.** `NumberInput` writes `canIncrement` and
  `canDecrement` once in `derived`, and every target keeps them up to date
  (`src/components/number-input.ts`).
- **A compound component.** `RadioGroup` shares its value with each `Radio`
  through a context. The provider is a `fragment` that only React renders as
  an element, while Vue and Svelte provide the context from the script
  (`src/components/radio-group.ts`, `src/components/radio.ts`).
- **A consumer's class and style on a root that spreads `rest`.**
  RadioGroup's root spreads `withoutClass(rest)`, the attributes it does
  not declare without the consumer's class, and its class list ends with
  `consumerClass(rest)`; both come from `@scaffold-ui-kit/helpers/runtime`
  and read `className` in React and `class` in Vue and Svelte. The
  consumer's class comes once, after the classes each styling gives the
  root, its BEM, SUIT CSS or
  Tailwind classes, so the root's layout converts to utilities like every
  other part's. The consumer's style, which the spread still carries,
  merges after the root's own, the Styles API object and the font size it
  computes from `size`, so the consumer's wins
  (`src/components/radio-group.ts`).
- **Per-target details.** `Checkbox` binds `indeterminate` once, which every
  target sets as a DOM property (React from a generated ref), and keeps it as
  a two-way value that a click clears. A `data-indeterminate` attribute shows the state in the HTML
  reference too. `Button` renders as a `<button>` or an `<a>`
  (`component="a"`) and has `leftSection` and `rightSection` slots.

## Components

`Alert`, `Badge`, `Button`, `Checkbox`, `InputWrapper`, `NumberInput`,
`Radio`, `RadioGroup`, `SegmentedControl`, `Switch` and `TextInput`.

## Targets

React, Vue 3.5, Svelte 5 in runes mode, and HTML, each in every styling:
`dist/semantic/<target>/`, `dist/utility/<target>/` and `dist/suit/<target>/`. A component's
stylesheet is a separate file inside the `mk.components` cascade layer
(`scaffold-ui-kit.ts`). A stylesheet a consumer copies moves to
`mk.owned`, after it, so their edits win over the kit's own rules.

Each scripted target is published both linked and unlinked
(`stylesheetLink: 'both'`), under its styling's name. The components themselves link no stylesheet. The target's barrel
(`mantine-style-kit-example/semantic/react`) and each component's own path
(`mantine-style-kit-example/semantic/react/TextInput`) are the linked modules: importing
a component brings its stylesheet and those of the components it renders,
`InputWrapper.css` with `TextInput.css`. `/unlinked`
(`mantine-style-kit-example/semantic/react/unlinked/TextInput`) is the component
alone, for an app that loads the styles itself, and each stylesheet is
published at its own path (`mantine-style-kit-example/semantic/react/TextInput.css`).
The `package.json` `exports` name both forms for every styling, and `sideEffects` marks only
the stylesheets, so a bundler keeps just the ones an app imports. The HTML
pages link their stylesheets directly.

## Three stylings

The styles are written once, as CSS: declarations on the template's nodes
or rules in a stylesheet beside it, with the kit's `--mk-*` tokens as CSS
variables. `stylings` in `scaffold-ui-kit.ts` delivers them three times:

```ts
stylings: {
  semantic: { styling: ['bem'] },
  utility: {
    styling: ['bem', 'tailwind'],
    tailwind: { convertStyles: true, unconvertedStyles: 'keep-style' },
    notes: [
      'These components carry Tailwind utility classes: make sure your Tailwind build scans the directory you copied them into.',
    ],
  },
  suit: { styling: ['suit'] },
},
```

`semantic` is the default: BEM classes on the elements and the rules in a
stylesheet. `utility` writes every declaration as a Tailwind utility on the
element it styles and keeps the BEM classes as names, for a consumer's own
selectors. `suit` names the same nodes by
[SUIT CSS](https://github.com/suitcss/suit/blob/master/doc/naming-conventions.md)
and writes the same rules against those names; see
[The SUIT CSS styling](#the-suit-css-styling). The Alert's root is one
node with a `variant` prop:

```ts
// The root carries no name of its own: it is the component, Alert, which
// the kit's `naming: { namespace: 'mk' }` writes as the class mk-alert.
attributes: {
  style: {
    // ...
    border: '1px solid transparent',
    background: 'var(--alert-light)',
    color: 'var(--mk-color-text)',
  },
},
variants: [
  variantFor('variant', ['filled', 'light', 'outline'], {
    filled: {
      background: 'var(--alert-color)',
      color: 'var(--mk-color-white)',
    },
    outline: {
      background: 'transparent',
      borderColor: 'var(--alert-color)',
    },
  }),
],
```

In `dist/semantic/react/` each arm is a modifier class with a rule of its
own:

```tsx
className={'mk-alert' + (variant === 'filled' ? ' mk-alert--filled' : '') + (variant === 'light' ? ' mk-alert--light' : '') + (variant === 'outline' ? ' mk-alert--outline' : '') + (className ? ' ' + className : '')}
```

```css
.mk-alert--filled {
  background: var(--alert-color);
  color: var(--mk-color-white);
}

.mk-alert--outline {
  background: transparent;
  border-color: var(--alert-color);
}
```

In `dist/utility/react/` the same node has no stylesheet. Its class
attribute, broken over lines here:

```tsx
className={'mk-alert flex gap-3 p-[0.75rem_1rem] rounded-[var(--alert-radius)] border border-solid'
  + (variant !== 'outline' ? ' border-transparent' : '')
  + (variant !== 'filled' ? ' text-[var(--mk-color-text)]' : '')
  + (variant === 'filled' ? ' mk-alert--filled [background:var(--alert-color)] text-[var(--mk-color-white)]' : '')
  + (variant === 'light' ? ' mk-alert--light [background:var(--alert-light)]' : '')
  + (variant === 'outline' ? ' mk-alert--outline [background:transparent] border-[var(--alert-color)]' : '')
  + (className ? ' ' + className : '')}
```

A stylesheet lets the modifier's rule override the base rule. A class list
has no such order, so a base declaration that an arm overrides is carried
only while that arm does not hold: `border-transparent` unless the variant
is `outline`. The base background gives way to two of the three variants,
and `variant` is typed as those three values with a default, so the one
that remains carries it: `[background:var(--alert-light)]` is among the
classes of `light`. The `border` shorthand is written as its width, style
and color for the same reason, since the arm replaces the color alone. A
value on Tailwind's scale takes the named utility (`gap-3`), a token takes
an arbitrary value that names the variable
(`rounded-[var(--alert-radius)]`), and a shorthand with no utility of its
own takes an arbitrary property (`[background:var(--alert-light)]`).

What the templates do so that the semantic and utility stylings both build:

- **A modifier a prop turns on is a variant.** The arm names the modifier
  and carries its style, in place of a `.mk-alert--filled` selector in the
  node's style. A part that changes with a prop of the root takes a variant
  of its own: the Checkbox body reverses under `labelPosition === 'left'`
  as `mk-checkbox__body--label-left`.
- **An error is a class beside the name.** The Checkbox input and the
  Radio turn red through a variant arm with the class `is-error` and the
  style key `'&.is-error'` on the node, whose rule
  (`.mk-checkbox__input.is-error`) weighs two classes and so outranks
  `:checked` as a stylesheet rule and as utilities. The Radio reads the
  error from its group's context.
- **A rule about another element stays CSS.** A selector that reaches an
  element from the one before it or around it has no utility, unless that
  other element carries a `group` or `peer` marker. With
  `unconvertedStyles: 'keep-style'`, such a key of a node's style is kept
  as a rule of the node's class in the component's stylesheet, and the
  rest of the node converts. The Checkbox's check mark shows by the state
  of the input before it:

  ```ts
  ':not(:checked, :indeterminate, [data-indeterminate]) + &': { opacity: 0 },
  ':is(:checked, :indeterminate, [data-indeterminate]) + &': { opacity: 1 },
  ```

  so `dist/utility/react/Checkbox.css` holds:

  ```css
  :not(:checked, :indeterminate, [data-indeterminate]) + .mk-checkbox__icon {
    opacity: 0;
  }

  :is(:checked, :indeterminate, [data-indeterminate]) + .mk-checkbox__icon {
    opacity: 1;
  }
  ```

  Both values of the property are kept, the hidden one too, so no utility
  and no rule set the same property. The kept rules still meet Tailwind's
  base layer, whose preflight resets borders and margins, so an app states
  one layer order with Tailwind's `base` ahead of the kit's layers (see
  [Preview](#preview)). Where a kept rule
  and a utility would set one property of an element, the build fails and
  names both. The build lists what it keeps, once per component:

  ```
  utility: src/components/checkbox.ts: warning: convertStyles keeps as stylesheet rules what has no utility form (unconvertedStyles: 'keep-style'): ':not(:checked, :indeterminate, [data-indeterminate]) + &', ':is(:checked, :indeterminate, [data-indeterminate]) + &'. ...
  ```

  The Switch is built the same way: its track, thumb and track labels take
  their state from the input's `:checked` through sibling and descendant
  selectors, so each property those rules change is written for both
  states, `:not(:checked) + .mk-switch__track` and
  `:checked + .mk-switch__track`, and its stylesheet keeps them. The
  Button's `@keyframes` are CSS of the component. The SegmentedControl's
  focus ring is the key `&:has(:focus-visible)` of the control's style,
  which converts to the `has-focus-visible:` variant.

All eleven components are in the utility styling. Eight of them have no
stylesheet there; `Button` keeps its `@keyframes`, and `Checkbox` and
`Switch` the rules above.

## Styles beside the template

`Badge`, `InputWrapper` and `Switch` keep their styles in a stylesheet
beside the template: `src/components/badge.styles.css` beside `badge.ts`.
The template names the parts and the variants and keeps the values it
computes from props:

```ts
// The root is the component, Badge: the class mk-badge.
attributes: {
  style: {
    ...colorVariables('badge'),
    '--badge-radius': { $expression: '`var(--mk-radius-${radius})`' },
  },
},
variants: [
  variantFor('size', SIZES),
  variantFor('variant', ['filled', 'light', 'outline', 'dot']),
],
```

```css
/* badge.styles.css */
.mk-badge {
  display: inline-flex;
  /* ... */
  background: var(--badge-color);
  color: var(--mk-color-white);
}

.mk-badge--xs {
  font-size: 0.5625rem;
}

.mk-badge--light {
  background: var(--badge-light);
  color: var(--badge-color);
}
```

`build` gives each rule to the node or the variant arm whose class its
selector names, then builds the template as it builds one with the styles
on its nodes. `.mk-badge--light` is the rule of the `light` arm, so the
utility styling writes it as utilities under that arm's condition, as it
does for the Alert above:

```tsx
variant === 'light' ? ' mk-badge--light [background:var(--badge-light)]' : '';
```

The Switch's stylesheet is where its selectors on other elements read as
plain CSS: `.mk-switch--label-left .mk-switch__body`, and
`:checked + .mk-switch__track .mk-switch__thumb` for the thumb that moves
when the input before the track is checked. The other eight components keep
style objects on their nodes; the two forms build to the same output.

## The SUIT CSS styling

`suit` builds the templates with `suit()` in place of `bem()`. The kit's
`naming: { namespace: 'mk' }` applies to it too, so a component is its
name in pascal case after the namespace, a part joins it with a hyphen in
camel case, and a modifier follows two hyphens:

```tsx
className={'mk-Checkbox' + (size === 'xs' ? ' mk-Checkbox--xs' : '') + ... + (labelPosition === 'left' ? ' mk-Checkbox--labelLeft' : '') + ...}
className={'mk-Checkbox-input' + (error ? ' is-error' : '') + ...}
className={'mk-Checkbox-icon' + ...}
```

The rules are those of the semantic styling, written against these
classes: `dist/suit/react/Checkbox.css` has `.mk-Checkbox-input.is-error`
and `:is(:checked, :indeterminate, [data-indeterminate]) + .mk-Checkbox-icon`.

A stylesheet beside a template is written for one styling's classes: the
rules of `badge.styles.css` name `.mk-badge--light`, a BEM class. The kit's
`stylesheetStyling` names that styling, and is left out here, since it is
the default one, `semantic`. The `suit` styling pairs each BEM class with
the SUIT CSS class the same node, modifier or state gets, and builds the
stylesheet as if it had been written for SUIT CSS. `dist/suit/react/Switch.css`
has the rules of `switch.styles.css` with their classes spelled anew:

```css
.mk-Switch--labelLeft .mk-Switch-body {
  flex-direction: row-reverse;
  justify-content: flex-end;
}

:checked + .mk-Switch-track .mk-Switch-thumb {
  inset-inline-start: calc(100% - var(--switch-thumb-size) - 1px);
}
```

So every component is in the `suit` styling, `Badge`, `InputWrapper` and
`Switch` with their stylesheets, and `TextInput` and `NumberInput`, which
are built on `InputWrapper`.

A key of a node's style names the node with `&` and a pseudo-class, so
every naming builds it. A key naming one styling's class, such as
`'&.mk-number-input__control--down'`, matches nothing in another, and the
build warns and names it; the NumberInput's line between its controls is
the key `':not(:first-child)'` of the second control for that reason.

## Build and check

```sh
npm install
npm run build        # render every template into dist/<styling>/<target>/
npm run typecheck    # tsc, vue-tsc and svelte-check over the templates, dist/ and the views
npm run check        # check the preview stories against the components
npm test             # the same props render the same markup in React, Vue and Svelte
npm run typecheck:consumer   # compile dist/ as a strict consumer would
npm run test:browser # build, compile the utility theme, then axe and the Tab walk over the form components' stories
```

`npm test` renders the Button matrix and the form fields on the server and compares
the targets, through `@scaffold-ui-kit/testing/render` and `/parity`, so a
prop or an attribute one target renders differently fails. `npm run
test:browser` starts the preview and sweeps the form components' stories in
light and dark with `/browser`. `npm run typecheck:consumer` type-checks the
built components under `@scaffold-ui-kit/testing/tsconfig.consumer.json`, the
options of a fresh Vite project.

## Preview

```sh
npm run preview          # serve the preview while you edit
npm run preview:build    # write a static preview into .preview-static/
```

The preview shows each story in React, Vue, Svelte and HTML side by side,
with a color scheme and a font option (the `preview` block in
`scaffold-ui-kit.ts`).
Its `styling` option switches every pane between `semantic`, `utility` and
`suit`. The utility components need a Tailwind build, as they do in an app:
`preview/tailwind.css` imports the theme and Tailwind and scans
`dist/utility/`, `npm run preview:css` compiles it, and the `utility`
styling loads the result as its theme. It opens with the layer order an app
using the kit beside Tailwind states too:

```css
@layer theme, base, mk.theme, mk.components, mk.owned, components, utilities;
```

Tailwind's `base` comes first, so its preflight does not override the kit's
rules, and its `components` and `utilities` come last, so a utility class
still wins over a kit rule. `npm run preview` and
`npm run preview:build` build the kit and compile it first.
Each component's stories are in `preview/stories/`. The views in
`preview/views.tsx` add a size and color matrix, a controlled form in React,
a `v-model` form in Vue (`preview/FormVue.vue`) and a `bind:` form in Svelte
(`preview/FormControls.svelte`).

## Add components to an app

`add` copies a built component, with the components and stylesheets it
imports and the theme, into an app, which then owns the files. Run the
example's command from the app's folder:

```sh
node path/to/mantine-kit/bin/add.mjs add text-input --target vue
node path/to/mantine-kit/bin/add.mjs add badge --target react --styling utility
node path/to/mantine-kit/bin/add.mjs add --list
```

The files go into `src/components/ui` unless you give
`--output-directory`, or run `initialize` to choose a layout. Import
`themes/default.css` once at the app's root.

`add` copies the `semantic` styling unless `--styling utility`,
`--styling suit`, or the `styling` that `initialize` wrote to the app's
settings, says otherwise.
A utility copy of `Badge` is `Badge.tsx` alone, with the theme: its classes
are styled once the app's Tailwind build scans the directory, and they read
the same `--mk-*` variables from `themes/default.css`. `add --list` shows
what each styling offers, one line per target; the React lines:

```
semantic (default):
  react: Alert, Badge, Button, Checkbox, InputWrapper, NumberInput, RadioGroup (Radio), SegmentedControl, Switch, TextInput
utility:
  react: Alert, Badge, Button, Checkbox, InputWrapper, NumberInput, RadioGroup (Radio), SegmentedControl, Switch, TextInput
suit:
  react: Alert, Badge, Button, Checkbox, InputWrapper, NumberInput, RadioGroup (Radio), SegmentedControl, Switch, TextInput
```

An app can own part of a component too. With `--own stylesheet` it copies
only the stylesheet, beside a module that imports it and re-exports the
component from the unlinked path, so only the app's copy of the rules
loads. With `--own component` it copies the component and imports the
kit's stylesheet for it from the package.
