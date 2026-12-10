# scaffold-ui-kit

Scaffold framework-agnostic UI kits powered by
[js-template-engine](https://www.npmjs.com/package/js-template-engine):
define components once as typed data templates and build them for React,
Vue, Svelte, and annotated reference HTML - with BEM, SUIT CSS and Tailwind
styling as configurable extensions.

A kit created by scaffold-ui-kit is an npm package with a single source of
truth in `src/components/`, built output per target in `dist/<target>/`,
and a consumer CLI that copies built components into consuming projects -
no engine dependency ever reaches a consumer.

## Create a kit

```bash
npx scaffold-ui-kit my-ui-kit
cd my-ui-kit
npm install
npm run preview   # builds the kit and serves it; npm run build without the preview
```

The first command runs `initialize`, the default command. It asks for the
targets (`react`, `vue`, `svelte`, `html`), the styling extensions (`bem`, `suit`, `tailwind`, or none), whether to include the
example components, and whether to set up the preview. Every example names
its nodes under `naming`, which each convention writes as its own classes,
keeps its rules as style objects on its nodes, and gives each value of the
Button's `variant` prop an arm under `variants` with the modifier's rule. The
examples also carry the literal BEM classes, so a kit with no naming
convention renders the same classes; a kit styled with `suit` and not `bem`
gets examples without them, named by SUIT CSS alone (`Button`,
`Button--secondary`, `Card-header`). Every choice can also be passed as a
flag for non-interactive use:

```bash
npx scaffold-ui-kit initialize my-ui-kit --targets react,vue --styling bem --no-examples
```

The `html` target builds annotated reference markup, not pages to paste:
`dist/html/Button.html` keeps its expressions (`{{ label }}`) and writes loops
and events as comments. For HTML to copy, open the preview's `code` view on a
story, which prints that story's markup with its values filled in.

A non-interactive run sets up the preview unless `--no-preview` is passed.

The preview is [@scaffold-ui-kit/preview](https://www.npmjs.com/package/@scaffold-ui-kit/preview),
which shows every component in each target, inside a shell (the interface
around them, charcell's here). Setting it up adds to the kit:

- a `preview` block in `scaffold-ui-kit.ts`, naming the charcell shell
  (`@scaffold-ui-kit/preview/shells/charcell`) and the kit's components as
  the preview's first source, with the kit's themes, its options and the
  prefix for the names the preview sets in each frame, and
  `preview/stories/` for story files, each of which curates what one
  component shows: its default props and its scenarios, the named states the
  preview lists under it;
- `@scaffold-ui-kit/preview`, `charcell` and `@zag-js/react` as dev
  dependencies, and a `preview` script (`scaffold-ui-kit-preview dev`) and
  a `preview:build` script (`scaffold-ui-kit-preview build`), each of which
  builds the kit first;
- with `--styling tailwind`, a Tailwind build the preview loads as the kit's
  theme: `tailwindcss` and `@tailwindcss/cli` as dev dependencies,
  `preview/tailwind.css` naming the built components and the story files as
  sources, a `preview:css` script that compiles it into
  `preview/tailwind.generated.css`, which the `preview` and `preview:build`
  scripts run after building the kit, and that file as the first entry of
  the preview block's `themes`.
  Run `npm run preview:css` before running `scaffold-ui-kit-preview generate`
  or `build` directly, so the theme they copy exists.

With or without the preview, `initialize` writes the kit's `exports`: per
scripted target (`react`, `vue` and `svelte`, the targets that build
components, where `html` builds reference markup) its barrel (`./vue`), through which the preview and package
consumers import the built components, and each of its component files, so a
consumer who copies only part of a component imports the rest from the kit.
`initialize` writes no `stylesheetPlacement`, so each target places its
stylesheets by its convention: React and html in a stylesheet beside each
component or page, Vue and Svelte in the component's own style block.
Unless the kit is styled with Tailwind classes, it also sets
`stylesheetLink: 'both'`, which applies to the targets whose stylesheets sit
beside their components: it exports each such target's unlinked components
and its stylesheets, and lists the stylesheets in `sideEffects` so a bundler
keeps only those of the components a consumer imports. A linked component imports its own stylesheet and an
unlinked one leaves loading it to the consumer (see
[Linked and unlinked components](#linked-and-unlinked-components)).

`npm run preview` builds the kit and serves it. The target panes show
the built components, so after changing a template while it runs, run
`npm run build` again.

A kit with the `svelte` target builds in Svelte's legacy mode (`export let`,
`<slot>`), which `initialize` leaves as the default. Set `svelte: { mode:
'runes' }` in the kit configuration for runes output. Both modes need Svelte 5.

A kit styled with Tailwind also gets an `add.notes` line, which tells a
consumer to make sure their Tailwind build scans the directory `add` copies
components into, and example components styled with utilities alone, with no
style block: the ones every button has on its node, and each `variant`
value's on its arm. Converted to CSS (`tailwind: { output: 'styles' }`),
each arm's utilities become the rule of the modifier class a naming
convention writes for it, or, in a kit without one, of a generated
attribute the arm sets while it holds.

Each scripted target's framework goes under `peerDependencies`, at the range
its generated components need: `"react": "^19.0.0"`, `"vue": "^3.5.0"`,
`"svelte": "^5.16.0"`. Each is optional when the kit has several scripted
targets, through `peerDependenciesMeta`, since a consumer uses one of them.
The same ranges go under `devDependencies`, for the kit's own build. `add`
prints the range to a consumer whose `package.json` doesn't list the
framework yet.

### Next steps

1. Add a component: a template in `src/components/`, as
   [Define components](#define-components) shows, then `npm run build`. A kit
   has no need of the `js-template-engine` commands the getting-started guide
   opens with; `npm run build` does their work.
2. Give it a story, `preview/stories/<Name>.story.ts`, for its default props
   and named states. A required prop needs a value there, or the component
   renders without it. The preview's
   [Story files](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/preview/documentation/story-files.md)
   page has the format.
3. Add tests, if you want them: [Testing and helpers](#testing-and-helpers).
4. Try `add` in a project of yours, from a tarball, before publishing:
   [Publish and consume](#publish-and-consume).
5. Run `npm publish`.

### Adding a target later

1. Add the target to `targets` in the kit configuration.
2. Add its `exports` entries to `package.json`; `initialize` writes these
   only for the targets chosen then. For a scripted target that is the barrel
   and its component files. A target that keeps its styles in its
   components' own files, as Vue and Svelte do by default, needs no more:

   ```json
   "./vue": "./dist/vue/index.ts",
   "./vue/*": "./dist/vue/*",
   ```

   A target whose stylesheets sit beside its components, as React's do by
   default, also exports its unlinked components and its stylesheets under
   `stylesheetLink: 'both'`:

   ```json
   "./react": "./dist/react/index.ts",
   "./react/unlinked": "./dist/react/unlinked/index.ts",
   "./react/unlinked/*": "./dist/react/*.tsx",
   "./react/*": "./dist/react/linked/*.ts",
   "./react/*.css": "./dist/react/*.css",
   ```

   A kit styled with Tailwind classes has no stylesheets to link, and writes
   the barrel, `"./react/*": "./dist/react/*.tsx"` and
   `"./react/*.css": "./dist/react/*.css"`, which reaches the stylesheet each
   React component gets once its utilities convert to CSS (`tailwind.output:
   'styles'`).
   Under the `partial`
   ownership `initialize` writes, where a consumer can leave a piece such as
   a stylesheet in the package and import it from there, a built piece no export reaches fails the
   build, naming the export to add; `scaffold-ui-kit-preview check` reports
   a scripted target without its barrel.
3. Add its framework under `peerDependencies` and `devDependencies`:
   `"react": "^19.0.0"`, `"vue": "^3.5.0"` or `"svelte": "^5.16.0"`
   (`"^5.20.0"` in runes mode). Mark each peer optional under
   `peerDependenciesMeta` when the kit has several scripted targets.
4. Run `npm run build`, which writes `dist/<target>/`.

Dropping a target is step 1 alone: the next build removes its output. In a
kit built into [one package per target](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/one-package-per-target.md), drop the
target from `packages` too; the build then leaves that package's files in
place, with a warning, since the package may be published on its own.

## Define components

Components are data templates in `src/components/` - TypeScript modules
default-exporting a template (with full autocompletion via
`defineTemplate`), or plain JSON:

<!-- example: scaffold-button -->
```ts
import { defineTemplate } from '@js-template-engine/types';

export default defineTemplate({
  type: 'component',
  name: 'Button',
  props: {
    label: { type: 'string', required: true },
    variant: { type: "'primary' | 'secondary'", default: 'primary' },
  },
  children: [
    {
      type: 'element',
      tag: 'button',
      passthrough: true,
      attributes: { class: ['button'], type: 'button' },
      conditionalAttributes: [
        {
          condition: "variant === 'secondary'",
          attributes: { class: ['button--secondary'] },
        },
      ],
      children: [{ type: 'text', expression: 'label' }],
    },
  ],
});
```

`passthrough` makes the button the component's root surface, so a consumer's
`disabled`, class and click handler land on it. The
[getting-started guide](https://github.com/djurnamn/js-template-engine/blob/main/documentation/getting-started.md)
covers the template format, and its "Coming from React" table maps what you
would reach for there to the format's names.

A type the kit's consumers use is declared on an `imports` line, which each
scripted target's file emits as written; the target's barrel re-exports it. A value
every instance shares, such as an id counter or a context, goes in a module of
the kit that an `imports` line imports, since Vue and Svelte run a component's
script once per instance. List that module under `add.shared` (see
[Publish and consume](#publish-and-consume)) so `add` copies it too:

<!-- example: scaffold-imports -->
```ts
imports: [
  "export type ButtonVariant = 'primary' | 'secondary';",
  "import { nextId } from 'my-ui-kit/scripts';",
],
```

### Styles in a stylesheet

A component can keep its styles in a stylesheet beside its template in
place of style objects on the nodes: `card.styles.css`, `card.styles.scss`,
`card.styles.sass` or `card.styles.less` beside `card.ts`.

```
src/components/
├── card.ts
└── card.styles.css
```

```css
.card {
  padding: 1rem;
}
.card--large {
  padding: 2rem;
}
.card__title {
  margin: 0;
}
```

`build` attaches each rule to the node its selector names before it renders
the template, by the classes the kit's styling gives the nodes (a `naming`
written by `bem`, or literal classes), so the component builds the same in
every target, stylesheet placement and stylesheet language. `.card--large`
goes to the variant arm or conditional class that adds `card--large`,
`.card:hover`, `@media` blocks and rules reaching the card's children
(`.card > * + *`) nest on the node, and rules for no node (`@keyframes`,
`:root`) become the component's own CSS. An SCSS or Less file is compiled
first, against the kit's `loadPaths`, and a Sass file resolves the kit's
own `pkg:` URLs as a template's styles do; Less needs the `less` package
installed in the kit.

The file can name the classes with naming tokens in place of their
spelling, so it reads the same under `bem` and `suit`:
`:--part(title)` is the title's class and `:--modifier(large)` a modifier's.
The root has no token of its own: a top-level `&` is the root, and a bare
`:--modifier(large)` the root's modifier.

```css
& {
  padding: 1rem;
}
:--modifier(large) {
  padding: 2rem;
}
:--part(title) {
  margin: 0;
}
```

In a kit with `stylingLanguage: 'scss'` a `.styles.scss` file is read as
SCSS instead, so the SCSS the kit delivers keeps its `@include`s, its
`@use` and `@forward` lines and its top-level variables for the consumer's
Sass build. A mixin or function definition, control flow, `@extend`, a
placeholder selector or a variable set inside a rule is an error naming
the line in the file; keep those in a module the file loads with `@use`.
The [styling guide](https://github.com/djurnamn/js-template-engine/blob/main/documentation/styling.md#a-stylesheet-beside-the-template)
has the details, and its
[Naming tokens](https://github.com/djurnamn/js-template-engine/blob/main/documentation/styling.md#naming-tokens)
section how a style names a component's classes under any naming, in a
template and in the kit's own Sass mixins.

A template has one such file, and a node takes its styles from one source:
a node styled both in the template and in the stylesheet is an error of
the template, as is a rule naming a class no node carries, and a pair of
rules the build would write in an order that could change which one wins.
A kit with a `stylingLayer` takes a stylesheet with at most one cascade
layer of its own. The build reports all of these with the template's other
errors. The
[stylesheet loader](https://github.com/djurnamn/js-template-engine/tree/main/packages/stylesheet-loader)
documents how a rule finds its node.

### Start from existing HTML

A component that exists as static HTML and a stylesheet can be imported
into the kit as a template to finish:

```bash
npx scaffold-ui-kit import card.html --stylesheet card.css
```

The command writes `src/components/card.ts` and, beside it,
`card.styles.css`, the stylesheet exactly as given, which the build
attaches as above. Where a rule of it cannot be attached to a node, such as
a rule for a class no element carries, nothing is attached: the whole
stylesheet is kept in the template's `style` as written, no stylesheet file
is written, and the report gives each reason. The classes are read
back as names with the kit's own naming convention and its options (the
`bem` or `suit` block and `naming`), so the template builds to the classes
the HTML has; a class the convention does not write stays a class. A kit
without a naming convention keeps every class as written. `--styles inline`
writes the rules into the template as style objects, and `--name` names the
component, which is otherwise named after the file.

Static HTML holds no props, events, conditions, iteration or slots, so the
template has none. The command prints what it guessed and what is left,
each with the path of its node, and `--report` writes that as
`card.import.md` beside the template. A modifier with a rule in the
stylesheet and no element carrying it is written as a variant with an empty
condition, and the build fails at it until the condition is written. An
existing template or stylesheet of the component is not overwritten without
`--force`.

The import checks its result as the kit builds it, in the kit's
`stylingLayer`. A stylesheet whose rules sit in one `@layer` block of that
layer is read without the block, which the build writes again; one with
other layers of its own is refused. A `style` attribute becomes the node's
style where that renders the same, and is otherwise left out and listed.
An SCSS, Sass or Less stylesheet is compiled with the kit's load paths and
its `pkg:` URLs, also when the file lies outside the kit.

Comments and `{{ }}` text in the HTML stay comments and text. To import the
html output of a build, the engine's own annotated HTML, pass
`--engine-annotations`: its marker comments and placeholders are then read
as the conditions, loops, slots, events and expressions they stand for,
each listed in the report.

## Build

```bash
npm run build   # runs scaffold-ui-kit build
```

`build` renders every template once per configured target:

```
dist/
├── react/
│   ├── Button.tsx
│   ├── Card.tsx
│   └── index.ts
├── vue/
│   ├── Button.vue
│   ├── Card.vue
│   └── index.ts
├── svelte/
│   ├── Button.svelte
│   ├── Card.svelte
│   └── index.ts
├── html/
│   ├── Button.html
│   └── Card.html
└── scaffold-ui-kit-manifest.json
```

The manifest describes the build for the kit's consumer command (see
[The kit manifest](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/kit-manifest.md)).

Each template is validated once, before any target renders it: a template
that breaks the format's rules is reported once, every violation on its own
line with its path, and rendered for no target. It is validated for every
scripted target, whichever the kit builds: a name the React, Vue or Svelte
output declares itself (Vue's `useAttrs`, React's `props`) cannot name a
prop, slot or binding, so a component stays buildable for every target, and
each target's own override checks run. Warnings and errors from
rendering are printed once the targets have run, each once: a message every
target reports carries the template's path alone, and one only some targets
report names them, as in `src/components/Panel.ts (vue): warning: ...`.

A kit with the `svelte` target that has Svelte 5 or later installed also
gets the Svelte compiler's warnings for each generated Svelte component,
compiled with the kit's own Svelte in its `svelte.mode`: each names the
warning's code and its place in the emitted file, as in
`src/components/Slider.ts (svelte): warning: a11y_no_static_element_interactions: ... (at dist/svelte/Slider.svelte:12:3)`.
A template silences one it cannot avoid with the Svelte extension's
`ignore`, which emits a `svelte-ignore` comment. The compiler's warnings
never fail the build. A component it cannot compile is an error, as in
`src/components/Slider.ts (svelte): error: js_parse_error: ... (at dist/svelte/Slider.svelte:4:10)`:
the build exits non-zero and leaves the file written, so you can read what
failed. A kit without Svelte 5 or later installed is not checked, and the
build prints a note saying so.

Each build also removes what the previous build wrote and this one did not -
the output of a deleted template or driver, or of a target dropped from the
configuration. In a kit built into packages, a directory the build no longer
writes into, such as a dropped target's package, is left as it is, with a
warning. It tells its own files by a record it keeps in
`node_modules/.cache/scaffold-ui-kit/build-record.json`, so files a kit puts in `dist/` itself are
left alone, and so is a built file edited since. A build that fails removes
nothing, so a component that failed keeps its last good files, and the
`index.ts` barrels and the `_index.scss` or `_index.css` stylesheet index
keep naming them beside every component
this build made, with a warning, as long as those files are there.

Configured styling extensions (BEM, SUIT CSS, Tailwind) contribute their classes to
every target's output. Targets, styling and the stylesheet placement live in
the kit configuration, `scaffold-ui-kit.ts`, which `initialize` writes:

<!-- example: scaffold-configuration -->
```ts
import { defineKit } from 'scaffold-ui-kit';

export default defineKit({
  name: 'my-ui-kit',
  targets: ['react', 'vue', 'svelte', 'html'],
  styling: ['bem'],
});
```

`defineKit` gives the configuration its type and returns it as it is. The
same keys can be written as JSON in `scaffold-ui-kit.json` instead. The build
and the preview find the configuration the same way: the file
`--configuration <path>` names, relative to the directory the command runs
in, else the one the kit's `package.json` names
as `"scaffold-ui-kit": { "configuration": "<path>" }`, relative to the kit
root, else `scaffold-ui-kit.ts` or `scaffold-ui-kit.json` in the kit root.
Both in the root is an error. A file the pointer or `--configuration` names
can be any module type the build loads, `.ts`, `.mts`, `.cts`, `.js`, `.mjs`
or `.cjs`, or `.json`. A kit configured in `scaffold-ui-kit.config.json` is
still read, with a warning naming the file to move to, until 3.0.0.

Optional keys set where the stylesheets go and how they are written
(`stylesheetPlacement`, `stylingLanguage`, `stylingNesting`,
`stylingClassScope`, `loadPaths`, `stylesheetLink`,
`compiledStylesheetDirectory`, `stylingLayer`, `baseStylesheet`), how the
kit is delivered (`packages`, `stylings`, `defaultStyling`,
`stylesheetStyling`, `add`, `parts`), and each extension's options (`bem`,
`suit`, `naming`, `tailwind`, `svelte`). A key the configuration does not
take fails the build with its path and the keys allowed there.
[Kit configuration](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/kit-configuration.md) describes every key and its
default.

## Hand-written drivers

Some components need behavior a template can't express - local state, an effect,
a third-party headless library. Author those by hand, per target, under
`src/drivers/<target>/`. A driver is a component you write in each framework,
and a template named `<Name>Visual` holds the generated markup it composes:

```
src/
├── components/
│   └── ToastVisual.ts      # generated markup, every target
└── drivers/
    ├── react/Toast.tsx     # hand-written behavior, composing ToastVisual
    ├── vue/Toast.vue
    └── svelte/Toast.svelte
```

`build` copies each driver verbatim into `dist/<target>/`, subdirectories and
all, and the target's barrel re-exports it beside the generated components - so a
consumer imports both `Toast` and `ToastVisual` from the one target entry.
Drivers belong to the scripted targets; `src/drivers/html/` is ignored. A driver whose file
name collides with a generated component, or with a file the build writes
itself - `index.ts`, `_index.scss` for a target with SCSS sheets and
`_index.css` for one with CSS sheets (except under `packages`, where the
index goes to the styles package), and under
`stylesheetLink: 'both'` `unlinked/index.ts` and anything in `linked/` -
fails the build rather than overwriting it.

### Spelling classes in a driver

A driver that toggles a state, reads a part with `querySelector` or hands a
class to a script needs the classes the build gives the component. Under a
styling with a naming convention (`bem` or `suit`), a driver imports
`./naming`, as it imports its Visual, and `build` writes `naming.ts` beside
the components of each scripted target whose drivers (or their helper
modules) import it, or whose generated components import it through their
template's `extensions.<target>.imports`: a `use-bem` or `use-suit`
instance configured as the kit is (its separators, state form, casing and namespace), exported as
`naming`. A target whose drivers never import it gets no file, so a kit
that does not use it needs neither package. `naming(component)` returns the
component's class name generator:

```tsx
// src/drivers/react/ScrollArea.tsx
import { naming } from './naming';
import { ScrollAreaVisual } from './ScrollAreaVisual';

const scrollArea = naming('ScrollArea');

scrollArea(undefined, { scrolling: true }); // 'scroll-area scroll-area--scrolling'
scrollArea('grip', undefined, { dragging: true }); // 'scroll-area__grip scroll-area__grip--dragging'
root.querySelector(scrollArea.selector('grip')); // '.scroll-area__grip'
```

The generator writes what the build writes, so a modifier or state family
computed at runtime (`columns-${count}`) is spelled the same way. A
consumer who copies the driver copies `naming.ts` with it, and the copy
imports `use-bem` or `use-suit`: list it in the kit's `dependencies` or
`peerDependencies` (`devDependencies` do not reach the consumer). Until it
does, the build warns, naming the package, and a kit built into packages
fails the build.

A script the kit shares across stylings, such as one in `src/scripts/`,
stays the same under every styling: it takes the naming, or the classes it
needs, from the driver that calls it, as an argument.

Under a styling with no naming convention (Tailwind alone) or with classes
scoped to their stylesheet (`stylingClassScope: 'module'` or
`stylingLanguage: 'vanilla-extract'`), no `naming.ts` is written, and a
driver that imports it fails the build, naming the driver and the styling;
a generated component whose template imports it fails the same way, naming
the template:

```
drivers/react/ScrollArea.tsx: error: imports './naming', the naming module the build writes only under a naming convention (bem or suit), which the kit's styling (tailwind) does not apply; under this styling the driver takes its classes some other way, such as from a prop or a constant of its own
```

Where the build writes the module, a driver or a generated component named
`naming` fails the build, since `./naming` has to lead to the module;
elsewhere such a name builds as any other. A kit whose styling has no naming
convention may keep a `naming.ts` of its own among a target's drivers, and
the build copies it as any other.

A driver's own stylesheet spells its classes the same way. A `.css`,
`.scss` or `.less` file beside the driver and named as it is
(`src/drivers/react/Select.css` beside `Select.tsx`) is read for naming
tokens, as a template's stylesheet source is: `:--part(trigger)`,
`:--modifier(compact)` and `:--state(open)` are written as the classes the
styling's convention gives the component the driver renders, and the rest of the file
stays as written, in its own language. So one stylesheet serves every
styling of the kit:

```css
/* src/drivers/react/Select.css */
:--state(open) > :--part(trigger) {
  outline: 1px solid;
}
```

Under `bem` the build writes `.select--open > .select__trigger`, and under
`suit` `:where(.Select).is-open > .Select-trigger`. The component is the
one the driver imports from the kit's templates, its Visual: a driver
`SelectDriver.tsx` importing `./SelectVisual`, whose root names its
component `Select` (`naming: { component: 'Select' }`), writes its tokens for
`Select`, whatever the driver itself is called. A driver that imports no
generated component, or more than one, writes them for the component its
own name gives; an import of types alone (`import type { SelectProps }`),
or one in a comment, does not count. A token in a comment or a string is
no token, so a stylesheet whose only token is in a comment is copied as it
is. The names come from the templates whose root names that
component: their parts, modifiers and states, `setElsewhere` included. A
name they do not declare fails the build with the same error a template's
stylesheet source gives, naming the rule and its line, and a component no
template names fails it too. Each error also names the styling, the
component the tokens were written for, and whether that is the Visual the
driver imports or the driver's own name:

```
drivers/react/Select.css: error: Under the styling 'semantic', its naming tokens are written for the component 'Select', which 'SelectVisual' names at its root, the generated component drivers/react/Select.tsx imports. The rule ':--part(icon)' (line 1) holds a naming token that cannot be written: the naming token ':--part(icon)' names a part that no node of '.select' has; its parts are 'trigger'
```

A part that another template declares is not one of the imported Visual's
names. Import the Visual that declares it, or list it on the root of the
Visual the driver imports, as a part the driver puts in the markup:
`naming: { component: 'Select', setElsewhere: { parts: { icon: {} } } }`.
A driver with no Visual of its own can declare its names the same way, on
a small template whose root names its component. A stylesheet without
tokens is copied as it is, and one whose driver a styling leaves out is
left out with it.

Under a styling with no naming convention, or with classes scoped to their
stylesheet, a token fails the build, naming the file and the styling:

```
drivers/react/Select.css: error: holds naming tokens, which the build writes as classes only under a naming convention (bem or suit), and the styling 'utility' does not apply one; write the classes in the stylesheet itself, or keep the driver out of this styling
```

The written file is the one the kit manifest records beside the driver, so
a consumer who copies the driver copies it as that styling spells it.

A driver that is a compound's root, with parts of its own, has no template to
list them in; the kit configuration's `parts` lists them instead (see
[The kit manifest](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/kit-manifest.md)).

The kit's `tsconfig.json` checks everything under `src/`, so a kit that
adds a `.tsx` driver adds `@types/react` to its `devDependencies` for its
own `tsc`.

## Publish and consume

To try the kit in a project first, build and pack it and install the tarball:

```bash
npm run build && npm pack   # in the kit; writes my-ui-kit-0.1.0.tgz
cd ../my-app
npm install ../my-ui-kit/my-ui-kit-0.1.0.tgz
npx my-ui-kit add button --target react
```

When that works, publish:

```bash
npm publish
```

The published kit ships its built `dist/` and a consumer command, run by
[`@scaffold-ui-kit/add`](https://www.npmjs.com/package/@scaffold-ui-kit/add),
the kit's one runtime dependency, which uses Node built-ins only. Consumers
copy components into their project without installing anything else:

```bash
npx my-ui-kit initialize         # where copies go, what the consumer owns
npx my-ui-kit add button --target react
npx my-ui-kit add                # interactive
npx my-ui-kit add --list         # what's available
npx my-ui-kit status             # what was copied, edited, changed in the kit
npx my-ui-kit update             # bring the copies to the installed kit
```

`initialize` writes the consumer's settings for the kit (`my-ui-kit.json`,
or the name `add.consumerConfiguration` gives): the target, a layout that
places each component, stylesheet, part and shared module, an import alias,
and what they own. `add` copies a component as those settings place it -
flat into `./src/components/ui` without settings - together with what it
needs: the Visual a driver composes, a separate stylesheet, the shared
files it reaches. Every import between the copies is rewritten, and a piece
the consumer does not own is imported from the package by the specifier the
manifest records: a stylesheet-only copy gets a module that loads it and
re-exports the component, a component-only copy links the kit's compiled
CSS. Each copied component links its own stylesheet, however the kit was
built; `--stylesheet-link none` copies them unlinked instead. `add` records
every file in a ledger (`.my-ui-kit/copies.json`, with each file's content as
written under `.my-ui-kit/bases/`), so `status` can tell the consumer's edits
from the kit's changes and `update` can merge the kit's changes into edited
copies with `git merge-file`. Afterwards `add` lists the packages the copies
need - the target's framework, what they import, and the kit for what stays
in it - with the kit's own version ranges, leaving out what the consumer's
`package.json` already has. The
[`@scaffold-ui-kit/add` README](https://www.npmjs.com/package/@scaffold-ui-kit/add)
describes the whole workflow.

A kit whose built files import something that is not a component - a
scripts module, sass helpers, a theme file - declares those shared modules
under `add` in the kit configuration:

<!-- example: scaffold-add-configuration -->
```ts
add: {
  shared: [
    { name: 'scripts', source: 'src/scripts', copy: 'reached' },
    { name: 'styles', source: 'src/styles', exclude: ['index.scss'] },
  ],
  notes: [
    'Add the output directory to your sass loadPaths so `@use "styles/..."` resolves.',
  ],
},
```

Each `shared` entry names a file or directory in the kit (`source`, which
has to be in the package's `files`, since the consumer command copies it
from the published package: the build warns about one `files` leaves out,
of the kit or of one styling, naming the entry to add, such as
`"src/styles/theme.css"`; one that does not exist is a warning,
and the build leaves it out), the name a consumer's settings place and own
it by (`name`, default: the source's base name without its extension; a
default another module's name already takes is derived from the whole source
path instead, `vendor/lib` giving `vendor-lib`, with a warning), what a consumer who owns it copies (`copy`: `all`, the default,
or `reached`, only the modules the copied components import and the
modules those import inside the shared module), and any paths inside it to leave
out of the copy (`exclude`, relative to the source - an aggregate
stylesheet or a barrel that only the installed package needs). The
specifier the built files import a shared module by is the one the kit's
`package.json` `exports` give it: for a directory, the key of a pattern
export below it (`"./scripts/*": "./src/scripts/*.ts"` gives
`my-ui-kit/scripts`) or of an exact export of its index module (`index.ts`,
or `index.scss` or `_index.scss` for styles); a directory may instead
export each of its files on its own (`"./styles"`, `"./styles/base"`). Export
types beside it for TypeScript consumers, since the preview and the kit's
own consumers resolve it as a package import. `notes` are printed after a
successful `add`: the kit's own setup guidance. `consumerConfiguration`
names a consumer's settings file for the kit (default: the package name
with its scope joined by a hyphen, `@acme/ui` giving `acme-ui.json`).

A shared entry's `destination` and `specifier` are deprecated: a consumer's
settings place the module, and its specifier comes from `exports`. A build
that sets either prints a warning; they are removed in 3.0.0.

`--list` shows the names each target's barrel exports; a module a component
is composed of can still be named on the command line.

Kits are also usable as regular packages - each scripted target gets an
`index.ts` barrel re-exporting its components, generated and hand-written
alike, along with any `export type` / `export interface` a component
declares.

### The kit manifest

`build` writes `dist/scaffold-ui-kit-manifest.json`, which is all the kit's
consumer command reads of the kit besides its `package.json`.
[The kit manifest](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/kit-manifest.md) describes what it records, how
`add.ownership` and the package's `exports` let a consumer own part of a
component, `pkg:` URLs in a style preamble, compound parts and
`stylesheetDependencies`.

### Linked and unlinked components

Some consumers load a kit's styles once, as one bundle; others want each
component to bring its own stylesheet and nothing else. Taking both at once
loads every rule twice, so under `stylesheetLink: 'both'` each scripted
target publishes its components twice, linked and unlinked, and the
consumer picks between them at import time:

```
dist/react/
  Button.tsx          the component, rendered once, linking nothing
  Button.scss
  index.ts            the linked components: re-exports linked/Button
  linked/
    Button.ts         import '../../stylesheets/IconLabel.css';
                      import '../../stylesheets/Button.css';
                      import { Button as ButtonExport } from '../Button';
                      export * from '../Button';
                      export const Button = ButtonExport;
  unlinked/
    index.ts          the unlinked components: re-exports ../Button
dist/stylesheets/
  Button.css          Button.scss compiled, shared by every target
```

A linked module links the stylesheet of every component it renders, the
ones it composes first, so a `Button` that renders an `IconLabel` brings
both. The `baseStylesheet` comes first, and each component's
`stylesheetDependencies` ahead of its own sheet. Under `stylingLanguage: 'scss'` the build compiles each sheet with
sass against `loadPaths`, so neither export needs sass on the consumer's
side. A sheet that compiles to the same CSS on every scripted target is
written once, minified, to `dist/stylesheets` or the directory
`compiledStylesheetDirectory` names, and every target's linked modules link
that copy; a sheet that differs between targets is written into each
target's `linked/` directory instead. Naming the directory lets the linked
modules link the per-component sheets a kit already publishes on their own.
Only an `scss` kit's sheets are compiled and shared this way. A kit with
`stylingLanguage: 'css'` (the default, whatever its styling extensions)
emits plain CSS beside each component, and its linked modules and pages
link those sheets where they are, so every target keeps its own copy and
`compiledStylesheetDirectory` does not apply. The kit names the two exports
in its `package.json`:

```json
{
  "exports": {
    "./react": "./dist/react/index.ts",
    "./react/unlinked": "./dist/react/unlinked/index.ts"
  },
  "sideEffects": ["**/*.css", "**/*.scss"]
}
```

`sideEffects` lets a bundler drop the linked modules a consumer never
imports, along with their stylesheets. A linked module declares each
runtime export itself rather than passing it through, because a bundler
resolves a pass-through straight to the component and would drop the
linked module's stylesheets too: importing `Button` brings `Button.css` and
`IconLabel.css` and nothing else. A module that re-exports a package
through `export *` has exports the linked module cannot list, and the build
warns about it.

The `html` target has no modules to import: each page links its compiled
stylesheet, the shared copy when the sheet is the same as the scripted
targets', after the base stylesheet and the sheets of what it depends on,
so a browser can open it. `add` copies from the components either
way and links each copy to the stylesheet copied beside it, unless asked not
to.

### Several stylings

A kit can deliver its components in more than one styling, such as BEM
classes with a stylesheet and Tailwind utility classes, built from the same
templates, and its consumers choose the styling they copy.
[Several stylings](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/several-stylings.md) covers the `stylings`
configuration, the build's `dist/<styling>/<target>/` layout and its
exports, the manifest, and adding a second styling to a kit that has one.

### One package per target

`packages` builds each scripted target into a package of its own, beside a
package that holds the stylesheets, so each package's `package.json` says
what a consumer of one framework needs.
[One package per target](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/one-package-per-target.md) covers the
configuration, what the build writes into each package, and the
dependencies and peers it gives them.

## Testing and helpers

[`@scaffold-ui-kit/testing`](https://www.npmjs.com/package/@scaffold-ui-kit/testing)
tests a kit: it renders a component in each scripted target on the server and
compares the markup, type-checks the built targets as a strict consumer would,
and sweeps the preview's stories in a browser with axe and the keyboard. Its
README starts with the Vitest and Playwright setup.
[`@scaffold-ui-kit/helpers`](https://www.npmjs.com/package/@scaffold-ui-kit/helpers)
is for a kit that writes Sass modifiers or hand-written drivers: style helpers
for templates, and the runtime a driver calls on every target, Zag machines
included. A kit that does neither does not need it.

## Commands

| Command                                     | Purpose                                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `scaffold-ui-kit initialize [project-name]` | Scaffold a kit project (default command; `init` is a deprecated alias)                                                 |
| `scaffold-ui-kit build`                     | Render every template into `dist/<target>/`, and keep `bin/add.mjs` and the kit's `@scaffold-ui-kit/add` range current |
| `scaffold-ui-kit import <file.html>`        | Write a component template into `src/components/` from static HTML and its stylesheet, for a person to finish          |

`initialize` flags: `--targets <names>`, `--styling <names|none>`,
`--styling-class-scope <global|module>` (`module` scaffolds a CSS Modules
kit: `stylingClassScope: 'module'`, each stylesheet linked by its own
component, and full ownership for `add`),
`--examples` / `--no-examples`, `--preview` / `--no-preview`,
`--configuration <path>`, `-d, --directory <path>`. `--configuration` writes
the kit configuration to that path in the kit, a `.ts`, `.mts`, `.cts`,
`.js`, `.mjs` or `.cjs` module, or a `.json` file (default
`scaffold-ui-kit.ts`), and a path other than
`scaffold-ui-kit.ts` or `scaffold-ui-kit.json` is recorded in the kit's
`package.json`, where the build and the preview look for it.

`build` flags: `--configuration <path>`, the kit configuration to build with
in place of the one the kit gives, relative to the directory the command
runs in. `initialize --configuration` takes a path relative to the new kit's
root instead, and refuses the name `scaffold-ui-kit.config.json`.

`import` flags: `--stylesheet <path>`, `--name <name>`,
`--styles <sibling|inline>`, `--select <selector>`, `--report`, `--force`,
`--engine-annotations`, `--configuration <path>`. See [Start from existing HTML](#start-from-existing-html).

## License

MIT
