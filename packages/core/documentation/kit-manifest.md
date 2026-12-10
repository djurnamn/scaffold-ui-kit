# The kit manifest

Part of the [scaffold-ui-kit](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/README.md) documentation.


`build` writes `dist/scaffold-ui-kit-manifest.json`, which is all the kit's
consumer command reads of the kit besides its `package.json`. It names the
version of `scaffold-ui-kit` that wrote it, the kit and its targets, the
stylings the components are built with (each styling extension's name and
its `classKind`, `semantic` for BEM and SUIT CSS and `utility` for Tailwind), the `bem`,
`tailwind` and `svelte` blocks of the extensions in use with every default
filled in, the kit's `stylesheetLink`, `stylingLanguage`, `stylingNesting`,
`stylingClassScope`, `stylesheetPlacement` (and, when the targets' placements
differ, `targetStylesheetPlacements`, each target's by name, with
`stylesheetPlacement` then the first target's) and `loadPaths`, and per component its kebab-case
name, its compound membership, and its built files per target: the
component module (or the html page), the stylesheet the build emitted, that
stylesheet compiled to CSS, under `stylesheetLink: 'both'` its linked
module, the helper modules it reaches through relative imports (a
hand-written driver's), each with the imports it makes and the specifier
the kit's `exports` publish it under (the `naming.ts` a driver imports to
spell the kit's classes among them; see below), and `stylesheetDependencies`, the
components whose sheets the face or page links ahead of its own after the
base stylesheet, in that order. It also lists the shared modules with their
files, the excluded ones left out, and names the base stylesheet in
`baseStylesheet`: the shared module it belongs to and its file there
(`{ "module": "styles", "path": "src/styles/base.css" }`). A
specifier is bare, such as `my-ui-kit/styles`: a consumer tool writing a
stylesheet's `@use` of it adds `pkg:`, and a copied stylesheet that keeps
a `pkg:` URL compiles only in a project whose Sass build has a package
importer, such as Dart Sass's `NodePackageImporter`. `scaffold-ui-kit`
exports the manifest's type, `KitManifest`, beside `KIT_MANIFEST_FORMAT`
(the format this release writes, `1`) and `KIT_MANIFEST_PATH`. The manifest
has to be in the package's `files`; a `files` list that leaves it out fails
the build of a kit that declares its ownership, and is a warning otherwise.

A consumer can own part of a component: the component without its
stylesheet, importing the kit's compiled CSS for it, or the stylesheet
without the component, importing the component from the package. So every
piece a consumer can leave in the package has to be reachable through
`exports`: each scripted target's component modules and compiled
stylesheets, and each shared module's modules and stylesheets. A shared
module's other files, such as fonts and images, need no export: nobody
imports them on their own, so they travel with the stylesheets that
reference them through `url(...)`, copied with a copied stylesheet and left
in the package with one that stays there. Where several exports reach a
file, the most specific wins: an exact path, then the pattern with the
longer part before its `*`. The manifest records `"partial"` only when
every such piece has a specifier, and a piece without one is always copied
with its owner.

`add.ownership` says how a kit's consumers may own its components:

- `"partial"` - a consumer may own part of a component, and a piece no
  export reaches fails the build, with an export that would reach it:

  ```
  package.json: error: no export reaches dist/react/Button.tsx, dist/react/Card.tsx; for example, add "./react/*": "./dist/react/*.tsx" to "exports"
  ```

  Under `stylesheetLink: 'both'` the example puts the unlinked component
  under `/unlinked/` (`"./react/unlinked/*": "./dist/react/*.tsx"`), beside
  the linked module the target's barrel exports; the names are the kit's to
  choose. A separate-file kit that links each component to its own
  stylesheet (`stylesheetLink: "component"`) is warned: a consumer who owns
  only a stylesheet imports the package's component, which loads the kit's
  sheet beside their copy. `"both"` lets them import the component
  unlinked.

  When the kit's `exports` lacks more than one entry, as after a move to
  [several stylings](https://github.com/djurnamn/scaffold-ui-kit/blob/main/packages/core/documentation/several-stylings.md),
  the build reports them in one error instead, with the entries to paste
  into `exports`: for a target the exports reach nothing of, every entry
  `initialize` would write for it, each styling's under its name, and for
  any other piece the entry that reaches it. An entry that leads to a file
  is never replaced.

- `"full"` - its consumers copy every piece of a component, and the build
  requires no export per piece, as for a kit that exports only its barrels.
- Left out, the build records `"partial"` when every piece has a
  specifier, and `"full"` otherwise, warning of each piece no export
  reaches and going on; declaring `"partial"` turns those warnings into
  errors. An `scss` kit's sheets are compiled for consumers only under
  `stylesheetLink: 'both'` or a declared `"partial"`, so a kit that
  declares neither is recorded as `"full"`, with a warning saying so.

A kit scaffolded by `initialize` declares `"ownership": "partial"` and
exports its components and stylesheets this way:

```json
{
  "exports": {
    "./react": "./dist/react/index.ts",
    "./react/unlinked": "./dist/react/unlinked/index.ts",
    "./react/unlinked/*": "./dist/react/*.tsx",
    "./react/*": "./dist/react/linked/*.ts",
    "./react/*.css": "./dist/react/*.css",
    "./vue": "./dist/vue/index.ts",
    "./vue/unlinked": "./dist/vue/unlinked/index.ts",
    "./vue/unlinked/*": "./dist/vue/*",
    "./vue/*": "./dist/vue/linked/*.ts",
    "./vue/*.css": "./dist/vue/*.css"
  }
}
```

`./<target>/<Name>` brings the component's stylesheet with it and
`./<target>/unlinked/<Name>` leaves it to the consumer. A kit that later
moves to `stylingLanguage: 'scss'` also exports what the build compiles, as
the build's error names.

The html target always copies whole, as a page has no module to import.

Under a styling with a naming convention (`bem` or `suit`) and global
classes, `build` writes `naming.ts` into each scripted target's directory
whose drivers import it: a `use-bem` or `use-suit` instance configured with the options the manifest
records in its `bem` or `suit` block and `naming` (the separators, the state
form, the casing and the namespace), exported as `naming`. A driver that
imports it as `./naming` lists it among its helpers, recorded with the
package it imports:

```json
"helpers": [{ "path": "dist/react/naming.ts", "imports": ["use-bem"] }]
```

so a consumer who copies the driver copies the module beside it, and `add`
names `use-bem` among the packages to install, with the range the kit's
`package.json` lists. A kit built into packages adds the package to the
`dependencies` of each target package the module is written into, and
fails the build when neither the target's entry nor the kit root lists it.
Under a styling with no naming
convention, or with classes scoped to their stylesheet (CSS Modules,
vanilla-extract), the build writes no `naming.ts`, and a driver that
imports it fails the build, naming the driver and the styling.

A template's style preamble can load a stylesheet the kit itself publishes
by its `pkg:` URL, the URL a consumer's copy of the stylesheet loads it by
while the styles stay in the package:

```ts
style: '@use "pkg:my-ui-kit/styles/tokens" as *;',
```

Every Sass compile the build runs - the engine's under
`stylingLanguage: 'css'` and the build's own compiled stylesheets - resolves
the kit's own `pkg:my-ui-kit/...` URLs through its `package.json`
`exports` (`"./styles/*": "./src/styles/*.scss"` here), under the `sass`,
`style` and `default` conditions as Sass reads them and only to a
stylesheet, trying the variants Dart Sass tries for a URL without an
extension (the stylesheet extensions, the `_` partial, and `index` and
`_index`), and every other `pkg:` URL with Sass's package importer, from
the kit's `node_modules`. A consumer who copies such a stylesheet and leaves
the styles in the package needs that package importer in their own Sass
build.
Under `stylingLanguage: 'scss'` the emitted sheet keeps the URL as written.
`scaffold-ui-kit` exports the importers as `kitSassImporters(kitDirectory)`
for a tool that compiles the kit's Sass itself.

A compound's root lists its parts in its template's `parts`, such as
`parts: ['DialogTrigger', 'DialogContent']`; a root with no template, such
as a hand-written driver, lists them in the kit configuration's `parts`
instead. The manifest records `parts` on the root and `partOf` on each
part, a hand-written driver included. A part has to be one of the kit's
components and belongs to one compound, and the build fails otherwise.

A part that carries its root's classes and has no rules of its own, such as
a `TableTd` under the `Table`'s block, names the root in its template's
`stylesheetDependencies`: `stylesheetDependencies: ['Table']`. Its face and
page then link `Table.css` ahead of their own stylesheet, its linked module
imports it, from the styles package in a kit built into packages, and `add
table-td` brings the sheet with the part. Any component may list the
components whose sheets its classes come from, and the build fails on a name
that is not one of the kit's components. An html page also links the sheets
of the components it renders, since a page has no import that would bring
them: a `Field` page that renders a `Hint` links `Hint.css` ahead of
`Field.css`, each composed component after the ones it renders in turn. A
composed component with no stylesheet of its own adds no link. A scripted
component's composed modules import their own sheets, so its face links only
the declared ones. In order, a face or page links the `baseStylesheet`, the
sheets of what it depends on, then its own.
