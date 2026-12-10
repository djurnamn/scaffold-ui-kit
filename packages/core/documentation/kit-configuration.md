# Kit configuration

Part of the [scaffold-ui-kit](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md) documentation.

Optional keys are listed below. A key the configuration does not take, at
the top level or inside `add`, `stylingLayer` or an extension's block, fails
the build with its path and the keys allowed there, so a misspelled key
cannot be ignored silently. In `scaffold-ui-kit.config.json` a top-level key it does not
take is a warning instead, and ignored. `$schema`, for an editor that
checks a JSON configuration against a schema, is taken anywhere. `preview` holds the settings of
[@scaffold-ui-kit/preview](https://www.npmjs.com/package/@scaffold-ui-kit/preview),
which checks them.

- Entries of `targets` - each target `targets` lists is a name (`html`,
  `react`, `vue`, `svelte`) or an entry of the target's own settings: `{ target: 'vue', stylesheetPlacement: 'in-file' }`. A name
  alone takes the defaults. An entry's `stylesheetPlacement` places that
  target's stylesheets ahead of a styling's and the kit's. An entry takes
  `target` and `stylesheetPlacement`, and listing a target twice is an
  error.
- `stylesheetPlacement` (`inline` | `in-file` | `separate-file`) - where
  each component's stylesheet goes: `style` attributes, the component's own
  file (a `<style>` element or an SFC style block), or a stylesheet beside
  the component. Left unset, each target takes its convention: `react`
  writes `separate-file`, since an in-file React component renders its
  `<style>` element with every instance; `html` writes `separate-file`
  too, a stylesheet each page links; `vue` and `svelte` write `in-file`,
  the component's own style block. A kit built into `packages` places every
  target `separate-file` instead. The most specific setting wins: a target's
  entry in `targets`, then a styling's `stylesheetPlacement`, then this key,
  then the target's default. A kit that leaves both unset gets the
  conventional setup:

  ```ts
  targets: ['react', 'vue']  // react: separate-file, vue: in-file
  ```

  and one target is placed apart by its entry:

  ```ts
  targets: ['react', { target: 'vue', stylesheetPlacement: 'separate-file' }]
  ```

  Every rule below that depends on the placement applies to each target by
  its own: the build writes a target's stylesheets, its `_index.css` or
  `_index.scss` and its manifest entries by that target's placement, and
  `add` copies a React component with its stylesheet and a Vue component
  alone. A combination a target's placement cannot take is an error naming
  that target and what to set.
- `stylingLanguage` (`css` | `scss` | `less` | `vanilla-extract`, default `css`) - the
  build passes the engine the extension that writes the language (`sass()`,
  `less()` or `vanillaExtract()`), and the one that brings
  `stylingClassScope: 'module'` (`cssModules()`). `scss` emits nested
  SCSS; the `react` and `html` targets need
  `stylesheetPlacement: 'separate-file'` under it.
  A build that emits SCSS sheets (`separate-file`) also writes, for each
  target placed so, `dist/<target>/_index.scss`, a `@use` of every component sheet of that
  target, so a kit stylesheet that takes them all (an aggregate, a
  per-theme bundle) writes `@use "<path to dist>/react";` and the list
  follows the components. Under a `stylingLayer` with an `order` it writes
  `dist/<target>/_layer-order.scss` beside them too, the module every sheet
  loads first (see `stylingLayer`).
  A `css` build that emits stylesheets (`separate-file`) writes, for each
  target placed so, `dist/<target>/_index.css` beside them instead, an `@import` of every
  component sheet of that target, so a page with no build links them
  all with one `<link rel="stylesheet" href="dist/html/_index.css">`, and a
  bundler that meets `import 'my-ui-kit/react/_index.css'` inlines them in
  the same order. It imports the sheets rather than repeating them, so each
  rule stays in one file, and a relative `url()` in a sheet resolves from
  the sheet's own directory as it does when the sheet is linked alone; the
  cost is one more request before the browser fetches the sheets. Each
  sheet carries its own layer, so the index wraps nothing. Both indexes
  take the sheets in cascade order, as a page links them: the
  `baseStylesheet` first, when it is in the index's language and, in a kit
  built into packages, the styles package holds it, then each
  component after the components it renders and the ones its template
  names in `stylesheetDependencies`, alphabetical order deciding the rest.
  Under a
  `stylingLayer` with an `order` it states the order ahead of its imports,
  so the order holds before any sheet loads. A kit with `stylings` gets one
  per styling, in `dist/<styling>/<target>/`. The kit manifest doesn't
  list either index, and `add` copies neither: they are entry points
  into the package, and a consumer who copies components links or imports
  the stylesheets they copied.
  `less` emits nested Less sheets the same way, with the same placement
  rule, for the consumer's own Less build: the build compiles no Less, so a
  `less` kit takes neither `stylesheetLink: 'both'`, a declared
  `add.ownership: 'partial'` nor `compiledStylesheetDirectory`.
  `vanilla-extract` writes each stylesheet as a
  [vanilla-extract](https://vanilla-extract.style) module,
  `dist/<target>/<Name>.css.ts`, beside its component, which imports it
  (`import * as styles from './Button.css'`) and reads each class from its
  exports (`styles.button`, `styles.buttonPrimary`). The build compiles none
  of them and says so in a note: a consumer of the kit installs
  `@vanilla-extract/css` and builds with a vanilla-extract bundler
  integration, and a package that publishes the modules lists `**/*.css.ts`
  in its `sideEffects`. A component and its stylesheet belong together, so
  it needs `stylesheetPlacement: 'separate-file'` on every scripted target
  and the default `stylesheetLink` of `component`, and is an error beside
  `packages`,
  `compiledStylesheetDirectory`, `stylingClassScope: 'module'`,
  `stylingNesting: 'native'`, `add.ownership: 'partial'` and
  `bem.mode: 'runtime'`; each error names the key to change. An `html`
  target is built in `css`, since a static page has no build step to resolve
  a module. The kit is built for full ownership: `add` copies each component
  with its `<Name>.css.ts`. It can be one styling of a kit delivered in
  several. The preview does not run a kit built this way.
- `stylingNesting` (`flat` | `native`, default `flat`) - how a `css` kit
  writes nested styles: `flat` rules, or `native` CSS nesting (`&:hover`,
  nested `@media`), which a browser reads with no compile step, under every
  placement and target. `native` needs `stylingLanguage: 'css'`.
- `stylingClassScope` (`global` | `module`, default `global`) - whether the
  classes a component's stylesheet defines are global names or local to the
  stylesheet. `module` builds a kit of CSS Modules: each stylesheet is
  `dist/<target>/<Name>.module.css` (`.module.scss` or `.module.less` under
  those languages) beside its component, which imports it and reads every
  class it defines from it (`styles['button']` on react and svelte,
  `$style['button']` on vue). A class the stylesheet does not define, such as
  a Tailwind utility, stays a plain string. The consumer's bundler resolves
  the modules, so the build compiles none of them and writes no
  `_index.scss`. A component and its stylesheet belong together, so
  `module` needs each scripted target's `stylesheetPlacement` to be one it
  writes CSS Modules under (`separate-file`; `in-file` too for vue, whose
  style block takes the `module` attribute) and the default
  `stylesheetLink` of `component`, and is an
  error beside `packages`, `compiledStylesheetDirectory`,
  `stylesheetLink: 'both'` or `'none'`, `add.ownership: 'partial'` and
  `bem.mode: 'runtime'`; each error names the key to change and the value
  to give it. An `html` target is built under the global scope, with a
  build note saying so, since a static page has no build step to resolve a
  module: `dist/html` holds `<Name>.css` with the class names as written.
  The kit is built for full ownership: `add` copies each component with
  its stylesheet, linked as the module it is, and refuses
  `--stylesheet-link none`. `initialize --styling-class-scope module`
  scaffolds a kit configured this way; to turn `module` on in a kit
  scaffolded without it, set `stylesheetLink` to `component` (or remove
  it) and `add.ownership` to `full`.
- `loadPaths` (an array of directories relative to the kit root) - sass load
  paths for resolving `@use`/`@include` in component styles: under
  `stylingLanguage: 'css'` or `'less'` the kit can author SCSS helpers (mixins,
  functions, `$variables`) and still emit any stylesheet placement, the
  engine expanding them to plain CSS at build.
- `stylesheetLink` (`component` | `none` | `both`, default `component`) -
  `none` emits each `<Name>.css` and links it from nowhere, so a consumer of
  the kit decides how the styles are loaded: one aggregate stylesheet,
  per-component imports, or a build of its own. `both` publishes each
  component linked and unlinked from one build (see
  [Linked and unlinked components](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#linked-and-unlinked-components)).
  It applies to the targets placed `separate-file`: a component whose
  styles sit in its own file has no stylesheet to leave unlinked, so such a
  target builds as under `component`. In a kit of React and Vue by their
  defaults, `both` publishes each React component linked and unlinked and
  each Vue component as it is. `none` and `both` need
  `stylesheetPlacement: 'separate-file'` on at least one target.
- `compiledStylesheetDirectory` (a directory relative to the kit root,
  default `dist/stylesheets`) - where the build writes each component's
  stylesheet compiled to CSS when it is the same on every target: the sheet
  a linked module imports, and the one a consumer who owns a component but
  not its stylesheet imports from the package. The build compiles the
  sheets under `stylesheetLink: 'both'` or a declared partial ownership (see
  [The kit manifest](kit-manifest.md)). A sheet that differs between
  targets is written per target instead: into `linked/` under
  `stylesheetLink: 'both'`, beside its source otherwise. Needs
  `stylesheetPlacement: 'separate-file'` on at least one target, whose
  sheets it holds, and `stylingLanguage: 'scss'`: only
  SCSS sheets are compiled, a `css` kit's sheets are already CSS, and a
  `less` kit's are compiled by its consumers, so the build refuses the key
  there rather than ignore it. In a kit built into
  packages it is relative to the styles package.
- `packages` - builds each scripted target into a package of its own,
  beside a package of stylesheets (see
  [One package per target](one-package-per-target.md)). Every target needs
  `stylesheetPlacement: 'separate-file'`, set for the kit or in each
  target's entry, since the styles package holds each component's
  stylesheet.
- `stylings` - delivers the kit in several stylings, each by a name of the
  kit's choosing with its own `styling` and styling keys; see
  [Several stylings](several-stylings.md).
- `defaultStyling` - the name of the default styling of a kit with
  `stylings`; the first one listed when left out.
- `stylesheetStyling` - the name of the styling whose classes the kit's
  [stylesheets beside templates](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#styles-in-a-stylesheet) are written for,
  in a kit with `stylings`; the default styling when left out. The other
  stylings re-spell each stylesheet into their own classes (see
  [Several stylings](several-stylings.md)).
- `stylingLayer` (a layer name, or `{ "name": "...", "order": ["..."],
"owned": "..." }`) - wraps each emitted stylesheet's rules in that cascade
  layer, so a component holds the same cascade position however a consumer
  takes its styles. `order` declares the full layer order ahead of the
  wrapper, which a kit shipping one stylesheet per component has nowhere
  else to state. In an `scss` kit the order is a generated module,
  `_layer-order.scss`, holding only the `@layer` order statement, written
  into every directory the build writes component sheets into, or under
  `in-file` and `inline` beside the Vue and Svelte components whose style
  blocks load it; each loads it ahead of its other loads
  (`@use './layer-order' as *;`), so the
  statement compiles first whatever those modules emit - a mixins module
  that emits rules inside one of the layers would otherwise declare that
  layer first and reverse the order. A consumer who copies a sheet gets the
  module beside it (see the `add` package), and a stylesheet of the kit's
  own that `@use`s a target's `_index.scss` gets the statement first through
  the sheets. Every stylesheet the build compiles to CSS states the order
  first as well, once. `owned` names the layer a stylesheet a consumer copies
  moves its rules to, so their edited copy wins over the kit's own rules; it
  needs `order`, which has to list it after `name`.

  An app that loads the kit's stylesheets beside Tailwind's states one
  order for both sets of layers, ahead of its imports, with Tailwind's
  `base` before the kit's layers and its `components` and `utilities` after
  them. Otherwise the kit's layers, declared first, lose to `base`, and
  preflight (`border: 0 solid` among it) overrides the kit's rules:

  ```css
  @layer theme, base, kit.theme, kit.components, kit.owned, components, utilities;
  ```
- `baseStylesheet` (a path relative to the kit root, such as
  `"src/styles/base.css"`) - the kit's base stylesheet: the rules that
  belong to no component, such as body typography or a visually-hidden
  utility. Every component's face and page links it ahead of its own
  stylesheet, under every placement: an import on react and svelte, a
  `<style src>` block on vue, the first `<link>` of an html page, and under
  `stylesheetLink: 'both'` the first import of a linked module and the
  first link of a page. Under `stylesheetLink: 'none'` nothing links it, as
  nothing links the component sheets; the manifest still records it, so
  `add` copies it and links the copies to it.
  It is a `.css` file, or an `.scss` file in an `scss` kit and a `.less` one
  in a `less` kit; under `'both'` an `.scss` base is compiled as the
  component sheets are. The build registers it as a shared module, named
  after its file, unless an `add.shared` entry names its source or a
  directory holding it, which it is then a file of, so a
  consumer gets it with the first component they add and owns it as they
  own shared modules; list it in the package's `files`, and under
  `add.ownership: 'partial'` reach it through `exports`. A styling of
  several sets its own as `stylings.<name>.baseStylesheet`.
- `bem` - the BEM extension's options, taken when `styling` lists `bem`:
  `elementSeparator` (default `__`) and `modifierSeparator` (default `--`);
  `state` (`modifier` | `class`, default `modifier`), where `modifier`
  writes a state as a modifier of its node (`button--disabled`) and `class`
  as a class of its own (`is-disabled`); `statePrefix` (default `is-`), what
  a state's class starts with under `state: 'class'`, and a configuration
  error without it; `casing`, the case of
  each part of a name (`block`, `element`, `modifier`, `state`), each
  `kebab`, `snake`, `camel`, `pascal` or `verbatim`, or an object naming the
  case with `acronyms` (`word` | `upper`, for `camel` and `pascal`) or
  `letters` (`lower` | `upper`, for `kebab` and `snake`), kebab case by
  default, as in `casing: { block: 'pascal' }`;
  `mode` (`literal` | `runtime`, default `literal`), where `runtime` renders
  BEM classes as [`use-bem`](https://www.npmjs.com/package/use-bem)
  `bem(...)` calls for the scripted targets instead of literal strings; and
  `importSource` (default `use-bem`), the package providing `bem(...)` -
  add `use-bem` to the kit's dependencies when you use `mode: 'runtime'`.
- `suit` - the SUIT CSS extension's options, taken when `styling` lists
  `suit`: `casing`, the case of each part of a name (`componentName`, pascal
  case by default, and `descendantName`, `modifier` and `state`, camel case
  by default), each written as in the `bem` block.
- `naming` - what every naming convention of the kit (`bem`, `suit`)
  receives, set once: `namespace`, a word put in front of every component's
  name (`namespace: 'djui'` makes `Button` the class `djui-button` under BEM
  and `djui-Button` under SUIT CSS), and `root` (`named-components` |
  `always`, default `named-components`), when a component's root element is
  named without a `naming` of its own: in a component where some element
  has a `naming` object, or in every component. Under either, a root one
  of whose variant arms has a `modifier`, a `state` or a `style` is named
  too, unless it or its arms are written in a convention's own keys. A root that refers to another component is never named this way. A name written under a
  convention's own `extensions` block is written as given and takes no
  namespace. A kit written in one convention's keys builds in the other
  with no setting: every naming convention of a build reads the names
  written under `extensions.bem` and `extensions.suit`.
- `tailwind` - the Tailwind extension's options, taken when `styling` lists
  `tailwind`: `output` (`classes` | `styles` | `apply`, default `classes`),
  set to `styles` to convert the Tailwind utilities to plain CSS at build
  time, so the output needs no Tailwind build of its own, or to `apply` to
  write them as `@apply` statements (below); `darkSelector` (a
  selector), which with `output: 'styles'` writes `dark:` utilities under
  this selector instead of `@media (prefers-color-scheme: dark)` - a
  selector without `&` names a state of the page's root element,
  `'[data-mode="dark"]'` becoming `:where(:root:is([data-mode="dark"])) &`,
  which adds no specificity and which a preview option with
  `apply: { type: 'root-attribute', attribute: 'data-mode' }` turns on, so
  the preview shows the kit's dark styles, while a selector with `&` is
  used as written, with the specificity it spells, and a list has `&` in
  every member or in none ([Dark mode under a selector](https://github.com/djurnamn/js-template-engine/blob/main/packages/extension-tailwind/documentation/converting-utilities-to-css.md#dark-mode-under-a-selector)
  in the Tailwind extension's documentation has the details); and `convertStyles` (`true` | `false`, default `false`), the
  inverse of `output: 'styles'`, converting each component's authored
  `style` into Tailwind utility classes, a theme variable into its token's
  utility (`var(--color-zinc-900)` into `bg-zinc-900`); and `compiler` (`true`, or
  `{ theme: 'src/styles/tokens.css' }`), which with `output: 'styles'`
  converts the utilities through the `tailwindcss` version 4 installed in
  the kit, in place of the built-in table. `theme` is the kit-relative path
  of the stylesheet they compile against (`@theme` tokens, `@custom-variant`,
  `@utility`, `:root` and `.dark` variable blocks), so a kit with a theme of
  its own (`bg-primary`), arbitrary variants or composed utilities
  (`space-x-2`, `transition`) converts whole. The build loads the compiler
  once, and writes the compiled theme the converted components read (the
  theme's variable blocks and base rules, and the theme variables in use)
  to `tailwind-theme.css` in `compiledStylesheetDirectory`
  (`dist/stylesheets/` by default); a page loads it once beside the
  components. In a kit built into packages the file goes to the styles
  package. The manifest lists it as a shared module named `tailwind-theme`,
  like the ones under `add.shared`, so a consumer who owns the kit's shared
  modules gets it with the first component they add, with a note to load
  it once in their app, since no component imports it; publish it through
  `package.json` `exports` (`"./stylesheets/*.css"`) for a consumer who
  imports it from the package. Converted components need a reset, which
  no Tailwind build provides for them: without one a native button keeps
  its border. The simple route is one line in the theme file,
  `@import "tailwindcss/preflight.css" layer(base);`: the build compiles
  Tailwind's own preflight into `tailwind-theme.css`, once, so every
  consumer of the CSS styling who loads that file has the base a Tailwind
  build gives. Only an import that names preflight brings it;
  `@import "tailwindcss"` in the theme file adds neither preflight nor
  utilities. `preflightReset: true` beside `theme`
  (`compiler: { theme: 'src/styles/tokens.css', preflightReset: true }`)
  is the alternative that makes each component carry its own: every element of a component carries the part of the
  installed Tailwind's preflight that applies to it, in the `base.reset`
  cascade layer of the component's own stylesheet, and
  `tailwind-theme.css` holds preflight's `html` and `body` rules, so the
  kit writes no reset and a page loads that one file. A component whose
  root tag is decided at run time carries the rule of every element, each
  matched by its tag, and the build says so in a warning. It belongs to
  a styling that converts its utilities: beside another `output` it is a
  configuration error. With both, the imported preflight is the page's
  and `tailwind-theme.css` holds no second copy of the `html` and `body`
  rules. The theme stylesheet can also import a reset of the kit's own
  (`@import "./reset.css" layer(base);`), which is written
  into `tailwind-theme.css` with the theme's other rules. The preview's
  html source converts through the same compiler. Add `tailwindcss` 4.1.18 or later to the kit's dev
  dependencies; the Tailwind extension's README lists how the compiler's
  output differs from the table's. With `convertStyles`, `compiler` is
  loaded under every `output`. A style's variable of Tailwind's default
  theme becomes its utility while the kit's theme leaves that utility
  reading it, and a variable of the kit's theme becomes its token's
  utility only where the theme stylesheet is a shared module of the
  styling: `add` copies it to the consumer, whose Tailwind build can then
  load it. The theme file and every local stylesheet it reaches through
  `@import` each have to lie in a shared module (in `add.shared`, the
  styling's own `shared`, or the `baseStylesheet`) that `add` copies whole:
  the module that is the file, or a directory holding it that does not
  exclude it, and in both cases not `copy: 'reached'`, which copies only
  what the components import. A Tailwind build that
  does not load the theme generates no rule for `bg-primary`, and the
  style would be lost without an error, so otherwise the variable stays an
  arbitrary value, `bg-[var(--color-primary)]`, which needs only the
  variable at run time. No `tailwind-theme.css` is written under
  `output: 'classes'`; give the shared theme a note telling consumers to
  import it from their Tailwind entry:

  <!-- example: scaffold-convert-styles-theme -->
  ```ts
  import { defineKit } from 'scaffold-ui-kit';

  export default defineKit({
    name: 'my-ui-kit',
    targets: ['react'],
    styling: ['tailwind'],
    tailwind: {
      convertStyles: true,
      compiler: { theme: 'src/styles/theme.css' },
    },
    add: {
      shared: [{ name: 'theme', source: 'src/styles/theme.css' }],
      notes: [
        'Import theme.css from your Tailwind v4 entry stylesheet, after @import "tailwindcss".',
      ],
    },
  });
  ```

  `output: 'apply'` gives the components semantic class names and
  stylesheets whose rules hold `@apply` statements, which the Tailwind
  build of the project a component is copied into resolves with that
  project's theme. Nothing is converted, so the kit needs no `tailwindcss`
  and no theme of its own to build. It takes scripted targets and a
  stylesheet their build reads, so `targets` may not list `html`, and
  each target's `stylesheetPlacement` is `'separate-file'`, or `'in-file'`
  for `vue` and `svelte`; `stylingClassScope` stays `global` and
  `stylingLanguage` is `css`, `scss` or `less`, since CSS Modules would
  rename the classes Tailwind's `group-*` and arbitrary variants select;
  and `convertStyles` cannot be on beside it. Each is a configuration error
  otherwise, reported for the styling that asks for it. `reference` (a package name or a path, or
  `false`; default `'tailwindcss'`) is the stylesheet the statements
  resolve against, written as `@reference` at the end of each component's
  stylesheet: a path is read from where the stylesheet lies, so a kit names
  one that holds for its consumers' copies, or leaves the default and lets
  them point it at their own Tailwind entry. The manifest records `output`
  and `reference`, and `add` prints a note saying that the consumer's build
  has to run Tailwind version 4 over the copied stylesheets, after the
  kit's `add.notes`.

  Two keys declare a fallback where a conversion has no answer, in place of
  the build error: `unconvertible` (`error` | `keep-class` | `apply`, default
  `error`), which with `output: 'styles'` leaves a utility that cannot be
  converted a class of its node, or writes it as an `@apply` statement of
  the node's rule; and `unconvertedStyles` (`error` | `keep-style`, default
  `error`), which with `convertStyles` leaves a style that has no utility
  form a rule of the node's class. The build prints a warning listing what
  each fallback took, a fallback that would leave two declarations of one
  value without an order is still an error, and the manifest records a
  fallback that is set. A kit that keeps classes or writes statements needs
  a Tailwind build at its consumers for those, which `add` says in a note.
  [Fallbacks](https://github.com/djurnamn/js-template-engine/blob/main/packages/extension-tailwind/documentation/fallbacks.md)
  in the Tailwind extension's documentation has the rules.

  Two keys work through the compiler and are a configuration error
  without `compiler`. `plainComposition` (`true` | `false`, default
  `false`, with `output: 'styles'`) writes shadows, rings, transforms,
  filters and gradients as plain declarations, without Tailwind's
  `--tw-*` custom properties and their `@property` rules, where the
  utilities composing them sit in one rule of a node; where they are
  spread over rules (a shadow and a `focus-visible:` ring, a ring on a
  variant arm) the node keeps the properties, which are what combine the
  rules. `classSource` (`true` | `false`, default `false`, under every
  `output`) reads the utilities written in a node's `class` and in the
  classes of its `conditionalAttributes` entries as if they were written
  in `extensions.tailwind.classes` and on a variant arm: under `styles`
  and `apply` they leave the markup and become rules, an entry's the rule
  of the entry's first remaining class, so each entry keeps one class of
  its own; under `classes` the markup is unchanged and they pass through
  `classMerge`. A class that is both a utility and a name the kit styles
  is a build error, and a class of the kit's own that is a utility's name
  is kept by listing it: `classSource: { except: ['container', 'grid'] }`.
  Where a utility under a condition and one on the node would apply
  differently as rules and as classes, every styling's build warns and
  names which applies in each. With `classSource`, `compiler` is loaded under
  `output: 'classes'` and `'apply'` too, to tell which classes are
  utilities, and no `tailwind-theme.css` is written there. All three keys
  are set at the top level or per styling, like the rest of the block,
  and the manifest records them with `compiler` under `tailwind`, per
  styling.

  `classMerge` (`{ importSource, name }`, with `output: 'classes'` only)
  names a function the built React, Vue and Svelte components pass their
  utilities through, so a later class replaces an earlier one it collides
  with, a variant arm's over the node's and a consumer's over both:
  `classMerge: { importSource: 'tailwind-merge', name: 'twMerge' }`. A
  node calls it when its utilities meet a class decided at run time; the
  classes of a naming convention never pass through it, and the html
  output, which runs no function, keeps every class. `name` is an
  identifier that is no reserved word, and no prop or import of a
  template may take it. The built components import the module, so the
  kit lists the package among its `dependencies`; `add` then prints it
  with the other packages a copy needs, and the manifest records the
  option.
- `svelte` - the Svelte extension's options, taken when `targets` lists
  `svelte`: `mode` (`legacy` | `runes`, default `legacy`), where `runes`
  builds the `svelte` target as Svelte 5 runes components (`$props()`,
  snippets and `{@render}`, `onevent` attributes) in place of the classic
  `export let`, `<slot>`, and `on:event` shape. Svelte 5 is the floor for
  both modes: legacy output can hold TypeScript in markup, which Svelte 4
  does not compile.
- `add` - the shared modules the components import, what the kit's consumer
  command says after a copy, the name of a consumer's settings file, and how
  consumers may own the components; see
  [Publish and consume](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#publish-and-consume).
- `parts` (an object of component names to lists of part names) - the
  parts of each compound whose root has no template, such as a
  [hand-written driver](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#hand-written-drivers), by root name:
  `"parts": { "DashboardShell": ["DashboardShellHeader"] }`. A root with a
  template lists its parts in the template instead, and naming one here
  fails the build, as does naming a root that is not a component of the kit.

A block for an extension the kit does not apply is an error, as is an
option set under both a block and its deprecated flat key.

Deprecated keys, still read with a build warning and removed in 3.0.0:
`stylingStrategy` is read as `stylesheetPlacement`; `bemElementSeparator`,
`bemModifierSeparator`, `bemMode` and `bemImportSource` as the `bem` block's
options; `tailwindOutput`, `tailwindDarkSelector` and `tailwindConvertStyles`
as the `tailwind` block's; and `svelteMode` as `svelte.mode`.
`scriptingStrategy` and `scriptingLanguage` have no effect: no target's
output contains a script.
