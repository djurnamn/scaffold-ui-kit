# Several stylings

Part of the [scaffold-ui-kit](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md) documentation.


A kit can deliver its components in more than one styling, such as a
semantic one (BEM classes and a stylesheet) and a utility one (Tailwind
classes), built from the same templates. Its consumers choose the styling
they copy. Name each styling under `stylings`, in place of the top-level
`styling`:

<!-- example: scaffold-stylings-configuration -->
```ts
import { defineKit } from 'scaffold-ui-kit';

export default defineKit({
  name: 'my-ui-kit',
  targets: ['react', 'vue'],
  stylesheetPlacement: 'separate-file',
  stylings: {
    semantic: {
      styling: ['bem', 'tailwind'],
      tailwind: { output: 'styles' },
    },
    utility: {
      styling: ['bem', 'tailwind'],
      exclude: ['DataGrid'],
      notes: [
        'These components carry Tailwind utility classes: make sure your Tailwind build scans the directory you copied them into.',
      ],
    },
  },
  add: { ownership: 'partial' },
});
```

- A styling's name is the kit's to choose: lower case, with digits and
  hyphens, and none of `html`, `react`, `vue`, `svelte`, `linked`,
  `unlinked` and `stylesheets`. The default styling is the one
  `defaultStyling` names, or the first listed: the one a consumer who
  chooses none copies, and the one the preview shows. Changing a kit's
  default styling is a breaking change for its consumers who never chose
  one; name it with `defaultStyling` before reordering `stylings`.
- Each styling takes `styling` and the styling keys a kit with one styling
  sets at the top level: `bem`, `suit`, `naming`, `tailwind`,
  `stylesheetPlacement`, `stylesheetLink`, `compiledStylesheetDirectory`,
  `stylingLayer`, `baseStylesheet`, `stylingLanguage`, `stylingNesting` and
  `stylingClassScope`. `styling`, `bem`, `suit`, `tailwind` and
  `compiledStylesheetDirectory` are set per styling and are an error at the
  top level beside `stylings`; the others at the top level are what a
  styling that leaves them out takes. Every other key, such as `targets`,
  `svelte`, `loadPaths`, `add`, `parts` and `preview`, is the kit's, and a
  styling replaces `add.shared` and `preview.themes` with its own `shared`
  and `preview`.
- `exclude` names the components a styling leaves out. A template whose
  styles do not convert for a styling fails the build like any other error;
  excluding the component there builds it for the other stylings alone.
  Each build says which components each styling leaves out, a compound's
  root takes its parts with it, and it is an error to exclude a name that
  is no component, a part without its root, a component another component
  of the same styling imports, or a component from every styling.
- A [stylesheet beside a template](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#styles-in-a-stylesheet) is written
  for one styling's classes: the one `stylesheetStyling` names, the
  default styling when it names none. Every other styling reads it in that
  styling's classes and writes it in its own: each class is paired with
  the class the same node, modifier or state gets there, so a BEM
  stylesheet's `.card--large .card__title` builds as `.Card--large
  .Card-title` in a `['suit']` styling. A rule naming another component's
  class for what a slot receives, `.card :is(.button--small)`, is spelled
  through that component's classes. A styling of utility classes alone,
  such as `['tailwind']`, names no node: there a rule of a node's own
  class goes to that node, and a rule needing a class the styling does not
  give (a variant arm's, one on another node) fails the template, naming
  the rule, its line, the class and both stylings.
- A key of a template's style object, or a selector of its component
  `style`, written in one styling's classes, such as `'&.card--raised'`,
  `'.card--large &'` or `'& .mk-button'`, matches nothing in a styling
  that names the node otherwise. In each styling other than the
  stylesheet styling, `build` warns and names the key and the class, for a
  class that a node of the component carries in the stylesheet styling,
  or that names another kit component there (its base, part or modifier
  class, or a state's written with the base), and that no node carries in
  the styling being built. A class no styling gives any node, a misspelled
  one or one another script sets (`'&.is-open'`, `'.dark &'`), is not
  warned of, and neither is anything in a kit with one styling. A
  pseudo-class (`':not(:first-child)'`) or a variant arm's own style names
  the node in every styling.
- A styling with a naming convention gives a class only to the nodes a
  `naming` names. A node with styles and no name is reached through a
  generated marker, `data-jte-node="Card-1"`, numbered among the unnamed
  nodes of its component, so naming one node renumbers the others. For a
  semantic styling to give more than markers, name the nodes it styles.
- A styling with a naming convention (`bem` or `suit`) and global classes
  gets its own [`naming.ts`](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md#spelling-classes-in-a-driver)
  in each scripted target's directory whose drivers import it,
  `dist/<styling>/<target>/naming.ts`, spelling that styling's classes. A driver that imports `./naming` fails
  the build of a styling that writes none, naming the styling; exclude it
  from that styling, or give it its classes another way there. A script
  the drivers share takes the naming from the driver that calls it, so it
  is the same in every styling.
- `notes` are printed by `add` for that styling, after the kit's
  `add.notes`. The line telling a consumer to have Tailwind scan their
  copies belongs to the styling that carries utility classes. A kit with a
  `stylingLayer` also tells an app that uses Tailwind which layer order to
  state, with Tailwind's `base` ahead of the kit's layers (see
  [`stylingLayer`](kit-configuration.md)).
- `shared` lists the styling's shared modules, in place of the kit's
  `add.shared`: a styling that sets it gives its consumers that list alone,
  an empty one none, and a styling that leaves it out takes the kit's. A
  Tailwind stylesheet of `@theme` tokens, which only a Tailwind build
  loads, belongs to the utility styling's list and not to that of a
  styling whose utilities convert to CSS.
- `preview` holds the keys of the kit's `preview` block the styling sets
  for itself, each in place of the kit's when the preview shows that
  styling. It takes `themes`, so each styling loads the stylesheets it is
  built with, such as its compiled `tailwind-theme.css`.
- Stories, and the slot fills they pass, are the kit's and shared by every
  styling. Style a fill with CSS that every styling's theme loads, not with
  one styling's classes or utilities.
- A styling that sets `tailwind.compiler` loads its own compiler and writes
  its compiled theme into its own directory.
- A styling with `tailwind.output: 'apply'` is checked against the kit's
  `targets` and its own `stylesheetPlacement`, and its note about the
  Tailwind build is printed for that styling alone.
- A styling's `stylesheetPlacement` places every target that has no
  placement in its entry of the kit's `targets`: an entry such as
  `{ target: 'react', stylesheetPlacement: 'separate-file' }` places that
  target in every styling. A styling takes no `targets` of its own. A target
  that neither sets takes its convention: React and html beside each
  component, Vue and Svelte in the component's own file.
- A target's entry places it in every styling, so a styling that needs
  `separate-file` (`vanilla-extract`, `compiledStylesheetDirectory`,
  `tailwind.output: 'apply'`) is an error for a target whose entry places
  it `in-file`. To keep Vue in-file under one styling and place it
  separately under another, give Vue no placement in `targets` or at the
  top level, and set `stylesheetPlacement: 'separate-file'` on the styling
  that needs it: the other stylings give Vue its convention.

`build` builds every styling for every target, each as a kit with that
styling alone builds, one level down: `dist/<styling>/<target>/`, with the
linked and unlinked modules of `stylesheetLink: 'both'` inside it and the
compiled stylesheets in `dist/<styling>/stylesheets/`. Nothing is built at
`dist/<target>/`. Export each styling under its name:

```json
{
  "exports": {
    "./semantic/react": "./dist/semantic/react/index.ts",
    "./semantic/react/*.css": "./dist/semantic/react/*.css",
    "./semantic/react/*": "./dist/semantic/react/*.tsx",
    "./utility/react": "./dist/utility/react/index.ts",
    "./utility/react/*.css": "./dist/utility/react/*.css",
    "./utility/react/*": "./dist/utility/react/*.tsx"
  }
}
```

A consumer who installs the kit as a package imports
`my-ui-kit/semantic/react` or `my-ui-kit/utility/react`. Under
`add.ownership: 'partial'` a piece no export reaches fails the build, and
the build prints one block with every entry the kit's `exports` is missing,
for every styling and target it checked. A styling and target the exports
reach nothing of gets the entries `initialize` writes for one styling,
under the styling's name, with the linked, unlinked and stylesheet entries
its `stylesheetLink` calls for; any other piece gets the one entry that
reaches it, such as one for a compiled stylesheet directory. Paste the
block into `exports` and build again. Entries the kit already has are left
out, an entry that leads to a file is never replaced, and the message names
any key the block replaces. A styling whose build fails before its exports
are checked is named, and its entries come with the next build.

The manifest stays one file. Its own keys describe the default styling, as
a kit with that styling alone records it, and it gains `defaultStyling`,
`stylings` and `stylingKeys`: every other styling by name with its own
`styling`, extension blocks, stylesheet settings, `ownership`, `notes`,
`components` and `shared`, in place of the manifest's. `stylingKeys` lists
the keys that are one styling's, which a reader takes from the styling's
entry alone. A component a styling leaves out is absent from that styling's
`components`.

The kit's consumers pick the styling once, when `initialize` asks, or per
run with `add --styling <name>`; `add --list` lists each styling's
components. See the
[`@scaffold-ui-kit/add` README](https://www.npmjs.com/package/@scaffold-ui-kit/add).

To add a second styling to a kit that has one: move `styling` and its `bem`
and `tailwind` blocks into a first entry of `stylings`, add the second
entry, and rewrite the `exports` so each names its styling's directory:
the next build prints the entries to add. The
built files move from `dist/<target>/` to `dist/<styling>/<target>/` and
the import paths with them, so publish it as a breaking release of the kit.
Copies its consumers made before keep working with `status` and `update`,
which find each copy's component in the default styling and record that
styling with the copy the first time `update` writes it. Keep the styling
those copies were made from as the default: a copy with no styling recorded
follows the default of the release it meets.

The `html` target is built for every styling. A page of a utility styling
carries the utility classes and no stylesheet, so it is styled once the
Tailwind build of the project it is copied into scans it. `packages` and
`stylings` are not combined: a kit built into one package per target is
delivered in one styling.

The preview shows every styling, as a `styling` option to choose among,
and opens on the default one unless `scaffold-ui-kit-preview --styling
<name>` names another; set the source's `moduleBase` to
`'my-ui-kit/{styling}'` so it imports each styling's modules. A component
a styling leaves out stays listed, and says so while that styling shows.
